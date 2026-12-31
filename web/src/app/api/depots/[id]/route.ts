import { clientIp, rateLimited } from "@/lib/server/rateLimit";
import { ensureDoc, parseAction, resolveActor, siteById } from "@/depot/server";
import { appendAction, type DepotDoc } from "@/depot/shift";
import { depotStoreKind, mutateDoc } from "@/depot/store";

// Shared depot shift.
//   GET  /api/depots/:id                      the shift log (current + recent past shifts)
//   POST /api/depots/:id { action, persona, at }   validate against permissions and append

const WINDOW = 10 * 60 * 1000;
const headers = { "cache-control": "no-store", "x-depot-store": depotStoreKind };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!siteById(id)) return Response.json({ error: "not_found" }, { status: 404 });
  if (rateLimited(`depot-get:${clientIp(request)}`, 3000, WINDOW)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const now = Date.now();
  try {
    const doc = await ensureDoc(id, now);
    return Response.json({ now, doc }, { headers });
  } catch {
    return Response.json({ error: "busy" }, { status: 503, headers });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const site = siteById(id);
  if (!site) return Response.json({ error: "not_found" }, { status: 404 });
  if (rateLimited(`depot-post:${clientIp(request)}`, 600, WINDOW)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const text = await request.text();
  if (text.length > 4000) return Response.json({ error: "too_large" }, { status: 413 });
  let body: { action?: unknown; persona?: unknown; at?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const action = parseAction(body.action);
  if (!action) return Response.json({ error: "bad_action" }, { status: 400 });
  const actor = resolveActor(site, body.persona);
  if (!actor) return Response.json({ error: "forbidden", reason: "View only" }, { status: 403 });
  const now = Date.now();
  try {
    await ensureDoc(id, now);
    const out = await mutateDoc<{ error?: string; doc: DepotDoc | null }>(id, (cur) => {
      if (!cur) return { next: null, write: false, result: { error: "not_found", doc: null } };
      const r = appendAction(site, cur, now, actor, action, typeof body.at === "number" ? body.at : undefined);
      return { next: r.doc, write: !r.error, result: { error: r.error, doc: r.doc } };
    });
    if (out.error) return Response.json({ error: "forbidden", reason: out.error, now, doc: out.doc }, { status: 403, headers });
    return Response.json({ now, doc: out.doc }, { headers });
  } catch {
    return Response.json({ error: "busy" }, { status: 503, headers });
  }
}
