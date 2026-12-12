import { GoogleGenAI, Type } from "@google/genai";
import { clientIp, rateLimited } from "@/lib/server/rateLimit";
import { PLAYLISTS } from "@/rider-app/music";

// In-car voice assistant. It turns what the rider says into a short spoken reply plus structured
// actions (order coffee, book a table, share ETA, climate, music). The screen carries out the actions;
// every partner is fictional and every order is simulated. Driving decisions are never available here:
// "pull over" only opens the emergency sheet, where the rider confirms with a tap.

const MODEL = process.env.CABIN_MODEL ?? process.env.RIDER_MODEL ?? "gemini-flash-latest";
const MAX_CHARS = 300;
const MAX_AUDIO_BASE64 = 600_000; // ~10s of 16 kHz mono WAV
const SILENCE_RMS = 0.004;

const SYSTEM = `You are the in-car voice assistant of a Copilot Rides robotaxi (fictional service). The rider is a passenger; the car drives itself.
Reply in one or two short, friendly spoken sentences (max 30 words). Never use markdown.
You can do these tasks by adding actions:
- order_coffee: order drinks/food from Corner Café (fictional), ready for pickup at the trip destination. items = short item names.
- reserve_table: book a table at Harbor Table (fictional) near the destination. party_size, time like "7:30 PM".
- share_eta: share the live ETA with a contact (first name).
- set_temperature: cabin temperature in °F, 62 to 80.
- play_music: playlist_id one of: ${PLAYLISTS.map((p) => `${p.id} (${p.name})`).join(", ")}. Omit to resume.
- pause_music.
- open_support: connect rider support (lost items, billing, questions about the ride or the service).
- open_emergency: the rider feels unsafe, is hurt, or asks to stop or pull over. Say you're opening emergency options.
You cannot drive, change the route, unlock doors or change speed. If asked, say so briefly and offer open_support.
Only add actions the rider clearly asked for. If the audio is unclear, set transcript to "" and ask them to repeat.
Ride context (JSON): {ctx}`;

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    transcript: { type: Type.STRING },
    reply: { type: Type.STRING },
    actions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: ["order_coffee", "reserve_table", "share_eta", "set_temperature", "play_music", "pause_music", "open_support", "open_emergency"] },
          items: { type: Type.ARRAY, items: { type: Type.STRING } },
          party_size: { type: Type.INTEGER },
          time: { type: Type.STRING },
          contact: { type: Type.STRING },
          temp_f: { type: Type.INTEGER },
          playlist_id: { type: Type.STRING },
        },
        required: ["type"],
      },
    },
  },
  required: ["transcript", "reply", "actions"],
};

function isSilentWav(base64: string) {
  const bytes = Buffer.from(base64, "base64");
  const samples = Math.floor((bytes.length - 44) / 2);
  if (samples <= 0) return true;
  let sumSq = 0;
  for (let i = 0; i < samples; i++) sumSq += (bytes.readInt16LE(44 + i * 2) / 32768) ** 2;
  return Math.sqrt(sumSq / samples) < SILENCE_RMS;
}

const VALID = new Set(["order_coffee", "reserve_table", "share_eta", "set_temperature", "play_music", "pause_music", "open_support", "open_emergency"]);

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || process.env.RIDER_CHAT_ENABLED === "false") return Response.json({ error: "offline" }, { status: 503 });
  if (rateLimited(`cabin:${clientIp(request)}`, 30, 10 * 60 * 1000)) return Response.json({ error: "rate_limited" }, { status: 429 });

  let body: { text?: string; audio?: string; context?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const audio = typeof body.audio === "string" ? body.audio : "";
  if ((!text && !audio) || text.length > MAX_CHARS || audio.length > MAX_AUDIO_BASE64) return Response.json({ error: "bad_request" }, { status: 400 });
  if (audio && isSilentWav(audio)) return Response.json({ transcript: "", reply: "I didn't catch that. Try again?", actions: [], no_speech: true });

  const ctx = JSON.stringify(body.context ?? {}).slice(0, 1500);
  const ai = new GoogleGenAI({ apiKey });
  try {
    const resp = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: audio ? [{ inlineData: { mimeType: "audio/wav", data: audio } }] : [{ text }] }],
      config: { systemInstruction: SYSTEM.replace("{ctx}", ctx), temperature: 0.2, maxOutputTokens: 1024, responseMimeType: "application/json", responseSchema },
    });
    const parsed = JSON.parse(resp.text ?? "{}");
    const actions = (Array.isArray(parsed.actions) ? parsed.actions : []).filter((a: { type?: string }) => a && VALID.has(a.type ?? "")).slice(0, 4);
    return Response.json({ transcript: audio ? (parsed.transcript ?? "") : text, reply: String(parsed.reply ?? "").slice(0, 300), actions });
  } catch (err) {
    console.error("cabin-assistant error", err);
    return Response.json({ error: "upstream" }, { status: 502 });
  }
}
