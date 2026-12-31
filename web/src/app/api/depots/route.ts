import { clientIp, rateLimited } from "@/lib/server/rateLimit";
import { allDocs } from "@/depot/server";
import { depotStoreKind } from "@/depot/store";

// GET /api/depots: current shift log for every depot (remote operations overview).
export async function GET(request: Request) {
  if (rateLimited(`depots-list:${clientIp(request)}`, 1500, 10 * 60 * 1000)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const now = Date.now();
  try {
    const docs = await allDocs(now);
    return Response.json({ now, shifts: docs.map((d) => d.current) }, { headers: { "cache-control": "no-store", "x-depot-store": depotStoreKind } });
  } catch {
    return Response.json({ error: "busy" }, { status: 503 });
  }
}
