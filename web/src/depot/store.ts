import type { DepotDoc } from "./shift";

// Depot shift logs. Upstash Redis when configured (same env vars as ride sessions), otherwise
// this server's memory. Kept for 7 days so audit history survives between demos.

interface Store {
  get(id: string): Promise<DepotDoc | null>;
  getMany(ids: string[]): Promise<(DepotDoc | null)[]>;
  put(d: DepotDoc, expected: number | null): Promise<boolean>;
}

const TTL_S = 7 * 24 * 3600;

const g = globalThis as unknown as { __depotDocs?: Map<string, DepotDoc> };
const memory: Store = {
  async get(id) {
    return g.__depotDocs?.get(id) ?? null;
  },
  async getMany(ids) {
    return ids.map((id) => g.__depotDocs?.get(id) ?? null);
  },
  async put(d, expected) {
    const map = (g.__depotDocs ??= new Map());
    const cur = map.get(d.siteId);
    if (expected === null ? cur : cur?.version !== expected) return false;
    map.set(d.siteId, d);
    return true;
  },
};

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
  const key = (id: string) => `depot:${id}`;
  return {
    async get(id) {
      const raw = await call(["GET", key(id)]);
      return raw ? (JSON.parse(raw) as DepotDoc) : null;
    },
    async getMany(ids) {
      const raws = (await call(["MGET", ...ids.map(key)])) as (string | null)[];
      return raws.map((r) => (r ? (JSON.parse(r) as DepotDoc) : null));
    },
    async put(d, expected) {
      return (await call(["EVAL", CAS, 1, key(d.siteId), expected === null ? "" : String(expected), JSON.stringify(d), TTL_S])) === 1;
    },
  };
}

const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
export const depotStore: Store = url && token ? redis(url, token) : memory;
export const depotStoreKind = url && token ? "redis" : "memory";

export async function mutateDoc<T>(id: string, fn: (d: DepotDoc | null) => { next: DepotDoc | null; write: boolean; result: T }): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await depotStore.get(id);
    const { next, write, result } = fn(cur);
    if (!write || !next) return result;
    if (await depotStore.put(next, cur ? cur.version : null)) return result;
  }
  throw new Error("conflict");
}
