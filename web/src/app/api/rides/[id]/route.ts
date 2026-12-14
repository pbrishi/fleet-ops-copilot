import { clientIp, rateLimited } from "@/lib/server/rateLimit";
import { advance, applyCommand, newSession, parseAction, touch, validSessionId, view, type Client, type RideSession, type Source } from "@/rides/machine";
import { mutate, storeKind } from "@/rides/store";
import type { State } from "@/rider-app/trip";

// Shared ride session for the rider app and the in-car screens.
//   GET  /api/rides/:id?client=app|cabin   current state (trip clock advanced to now) + activity log
//   POST /api/rides/:id  { action, source, client }   apply a command through the state machine
//   POST /api/rides/:id  { seed, client }             create the session from an app's saved state

const MAX_BODY = 400_000;
const WINDOW = 10 * 60 * 1000;
const clientOf = (v: unknown): Client => (v === "cabin" ? "cabin" : "app");
const sourceOf = (v: unknown, client: Client): Source => (v === "demo" ? "demo" : client);
const headers = { "cache-control": "no-store", "x-ride-store": storeKind };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validSessionId(id)) return Response.json({ error: "bad_id" }, { status: 400 });
  if (rateLimited(`rides-get:${clientIp(request)}`, 3000, WINDOW)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const client = clientOf(new URL(request.url).searchParams.get("client"));
  const now = Date.now();
  try {
    const s = await mutate(id, (cur) => {
      if (!cur) return { next: null, write: false, result: null };
      // Pure clock advances aren't stored (the next read recomputes them); phase changes and presence are.
      const advanced = advance(cur, now);
      const next = touch(advanced, client, now);
      return { next, write: advanced.version !== cur.version || next !== advanced, result: next };
    });
    if (!s) return Response.json({ error: "not_found" }, { status: 404, headers });
    return Response.json(view(s, now), { headers });
  } catch {
    return Response.json({ error: "busy" }, { status: 503, headers });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validSessionId(id)) return Response.json({ error: "bad_id" }, { status: 400 });
  if (rateLimited(`rides-post:${clientIp(request)}`, 1500, WINDOW)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413 });
  let body: { action?: unknown; seed?: unknown; source?: unknown; client?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const client = clientOf(body.client);
  const now = Date.now();

  try {
    if (body.seed !== undefined) {
      const s = await mutate(id, (cur) => {
        if (cur) return { next: cur, write: false, result: cur };
        const created = touch(newSession(id, now, body.seed as State), client, now);
        return { next: created, write: true, result: created };
      });
      return Response.json(view(s, now), { headers });
    }

    const action = parseAction(body.action);
    if (!action) return Response.json({ error: "bad_action" }, { status: 400 });
    const source = sourceOf(body.source, client);
    const out = await mutate<{ s: RideSession; notice?: string } | null>(id, (cur) => {
      if (!cur) return { next: null, write: false, result: null };
      const r = applyCommand(cur, action, source, now);
      const next = touch(r.session, client, now);
      return { next, write: r.changed || next !== r.session, result: { s: next, notice: r.notice } };
    });
    if (!out) return Response.json({ error: "not_found" }, { status: 404, headers });
    return Response.json({ ...view(out.s, now), notice: out.notice }, { headers });
  } catch {
    return Response.json({ error: "busy" }, { status: 503, headers });
  }
}
