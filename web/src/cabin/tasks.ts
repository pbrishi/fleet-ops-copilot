// Tasks the in-car assistant can do. Each one becomes its own widget on the home screen and
// updates as it progresses. All partners are fictional and every order is simulated.

import { PLAYLISTS } from "../rider-app/music";

export type AssistantAction =
  | { type: "order_coffee"; items: string[] }
  | { type: "reserve_table"; party_size: number; time: string }
  | { type: "share_eta"; contact: string }
  | { type: "set_temperature"; temp_f: number }
  | { type: "play_music"; playlist_id?: string }
  | { type: "pause_music" }
  | { type: "open_support" }
  | { type: "open_emergency" };

export type TaskKind = "coffee" | "reservation" | "eta";

export interface Task {
  id: string;
  kind: TaskKind;
  createdAt: number; // ms epoch
  items?: string[];
  partySize?: number;
  time?: string;
  contact?: string;
  place?: string; // where: the trip destination
}

export const COFFEE_SHOP = "Corner Café"; // fictional brand
export const RESTAURANT = "Harbor Table"; // fictional

const COFFEE_STEPS = [
  { at: 0, label: "Order received" },
  { at: 12, label: "Preparing" },
  { at: 50, label: "Ready for pickup" },
];

// Live status of a task, from how long ago it was created (seconds of real time).
export function taskStatus(t: Task, now: number, arrived: boolean) {
  const age = (now - t.createdAt) / 1000;
  switch (t.kind) {
    case "coffee": {
      const step = COFFEE_STEPS.filter((s) => age >= s.at).length - 1;
      return { step, steps: COFFEE_STEPS.length, label: COFFEE_STEPS[step].label, done: step === COFFEE_STEPS.length - 1 };
    }
    case "reservation":
      return age < 4 ? { step: 0, steps: 2, label: "Requesting a table…", done: false } : { step: 1, steps: 2, label: "Confirmed", done: true };
    case "eta":
      return arrived ? { step: 1, steps: 2, label: `${t.contact} knows you've arrived`, done: true } : { step: 0, steps: 2, label: "Sharing your live ETA", done: false };
  }
}

export function taskFromAction(a: AssistantAction, place: string | undefined, now: number, id: string): Task | null {
  if (a.type === "order_coffee") return { id, kind: "coffee", createdAt: now, items: a.items.length ? a.items.slice(0, 4) : ["Latte"], place };
  if (a.type === "reserve_table") return { id, kind: "reservation", createdAt: now, partySize: Math.min(12, Math.max(1, a.party_size || 2)), time: a.time || "7:00 PM", place };
  if (a.type === "share_eta") return { id, kind: "eta", createdAt: now, contact: a.contact || "Sam", place };
  return null;
}

// Keyword fallback, used when the live assistant is unavailable, so the demo still works offline.
export function parseCommand(text: string): { reply: string; actions: AssistantAction[] } {
  const t = text.toLowerCase();
  const actions: AssistantAction[] = [];
  const replies: string[] = [];

  if (/coffee|latte|cappuccino|espresso|americano|mocha|tea\b|muffin|croissant/.test(t)) {
    const items = ["oat latte", "latte", "cappuccino", "americano", "mocha", "espresso", "chai tea", "muffin", "croissant"].filter((i) => t.includes(i.split(" ").at(-1)!)).map(cap);
    actions.push({ type: "order_coffee", items: items.length ? items : ["Latte"] });
    replies.push(`Ordered from ${COFFEE_SHOP}. It'll be ready when you arrive.`);
  }
  if (/table|reserv|book|dinner|lunch/.test(t)) {
    const party = Number(t.match(/(?:for|party of)\s+(\d+)/)?.[1] ?? 2);
    const time = t.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    const at = time ? `${time[1]}:${time[2] ?? "00"} ${(time[3] ?? "pm").toUpperCase()}` : "7:00 PM";
    actions.push({ type: "reserve_table", party_size: party, time: at });
    replies.push(`Requesting a table for ${party} at ${at}.`);
  }
  if (/eta|share|let .* know|tell .* (i'm|i am)|running late/.test(t)) {
    const contact = text.match(/(?:with|tell|let)\s+([A-Z][a-z]+)/)?.[1] ?? "Sam";
    actions.push({ type: "share_eta", contact });
    replies.push(`Sharing your live ETA with ${contact}.`);
  }
  const temp = t.match(/(\d{2})\s*(?:°|degrees|f\b)/)?.[1];
  if (temp) {
    actions.push({ type: "set_temperature", temp_f: Number(temp) });
    replies.push(`Setting the cabin to ${temp}°.`);
  } else if (/cold|chilly|freezing/.test(t)) {
    actions.push({ type: "set_temperature", temp_f: 74 });
    replies.push("Warming it up to 74°.");
  } else if (/hot|warm|stuffy/.test(t)) {
    actions.push({ type: "set_temperature", temp_f: 67 });
    replies.push("Cooling it down to 67°.");
  }
  if (/pause|stop (the )?music|quiet/.test(t)) {
    actions.push({ type: "pause_music" });
    replies.push("Music paused.");
  } else if (/play|music|song|playlist/.test(t)) {
    const list = PLAYLISTS.find((p) => t.includes(p.name.toLowerCase().split(" ")[0])) ?? (/chill|relax|calm/.test(t) ? PLAYLISTS.find((p) => /chill|calm|focus/i.test(p.name + p.description)) : undefined);
    actions.push({ type: "play_music", playlist_id: list?.id });
    replies.push(list ? `Playing ${list.name}.` : "Playing your music.");
  }
  if (/emergency|unsafe|hurt|pull over|stop the car/.test(t)) {
    actions.push({ type: "open_emergency" });
    replies.push("Opening emergency options. Tap Pull over to stop safely.");
  } else if (/support|help|agent|human/.test(t) && !actions.length) {
    actions.push({ type: "open_support" });
    replies.push("Connecting you with rider support.");
  }
  if (!actions.length) return { reply: "I can order coffee, book a table, share your ETA, change the temperature or play music.", actions };
  return { reply: replies.join(" "), actions };
}

const cap = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
