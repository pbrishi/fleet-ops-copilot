import type { RideSession } from "./machine";

// Where ride sessions live. With Upstash Redis configured (UPSTASH_REDIS_REST_URL + _TOKEN, or the
// KV_REST_API_* names the Vercel integration sets) sessions are shared by every server instance and
// kept for a day. Without it they live in this server's memory: fine for local development, and on
// Vercel the apps re-seed the session from their own copy if an instance restarts.

interface Store {
  get(id: string): Promise<RideSession | null>;
  // Write only if the stored version is still `expected` (null: only if there is none yet).
  put(s: RideSession, expected: number | null): Promise<boolean>;
}

const TTL_S = 24 * 3600;
const MAX_MEMORY_SESSIONS = 500;

const g = globalThis as unknown as { __rideSessions?: Map<string, RideSession> };
const memory: Store = {
  async get(id) {
    return g.__rideSessions?.get(id) ?? null;
  },
  async put(s, expected) {
    const map = (g.__rideSessions ??= new Map());
    const cur = map.get(s.id);
    if (expected === null ? cur : cur?.version !== expected) return false;
    map.delete(s.id);
    map.set(s.id, s);
    if (map.size > MAX_MEMORY_SESSIONS) map.delete(map.keys().next().value!);
    return true;
  },
};

// Compare-and-set in one round trip, so two apps tapping at once can't overwrite each other.
const CAS = `local cur = redis.call('GET', KEYS[1])
if ARGV[1] == '' then
  if cur then return 0 end
else
  if not cur then return 0 end
  if cjson.decode(cur).version ~= tonumber(ARGV[1]) then return 0 end
end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`;

function redis(url: string, token: string): Store {
  const call = async (cmd: (string | number)[]) => {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cmd), cache: "no-store" });
    if (!res.ok) throw new Error(`redis ${res.status}`);
    return (await res.json()).result;
  };
  const key = (id: string) => `ride:${id}`;
  return {
    async get(id) {
      const raw = await call(["GET", key(id)]);
      return raw ? (JSON.parse(raw) as RideSession) : null;
    },
    async put(s, expected) {
      return (await call(["EVAL", CAS, 1, key(s.id), expected === null ? "" : String(expected), JSON.stringify(s), TTL_S])) === 1;
    },
  };
}

const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
export const store: Store = url && token ? redis(url, token) : memory;
export const storeKind = url && token ? "redis" : "memory";

// Read, change and write back a session, retrying if the other app wrote in between.
export async function mutate<T>(id: string, fn: (s: RideSession | null) => { next: RideSession | null; write: boolean; result: T }): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await store.get(id);
    const { next, write, result } = fn(cur);
    if (!write || !next) return result;
    if (await store.put(next, cur ? cur.version : null)) return result;
  }
  throw new Error("conflict");
}
