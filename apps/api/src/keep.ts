// Where the server's data lives between requests when the server itself doesn't last (on
// Vercel): each space's database file, whole and compressed, and the accounts. That is in
// Supabase, in one table (docs/supabase.sql), or in Redis with Upstash's REST interface. Both
// are asked over HTTPS. Nothing runs out by itself: an organisation is there until it is
// deleted.
//
// Several copies of the server may work on one space. Each version is stored only on top of
// the one it was made from, so none can overwrite what another has just written.

export interface Keep {
  version(space: string): Promise<number>; // 0 if there is nothing yet
  load(space: string): Promise<{ version: number; data: Uint8Array } | undefined>;
  save(space: string, after: number, data: Uint8Array): Promise<boolean>; // false if `after` isn't the latest any more
  drop(space: string): Promise<void>;
}

// The storage is there, but not ready. The message is for whoever is setting the website up.
export class NotSetUp extends Error {}

type Environment = Record<string, string | undefined>;

export function keepFromEnvironment(env: Environment, get: typeof fetch = fetch): Keep | undefined {
  return inSupabase(env, get) ?? inRedis(env, get);
}

const PATIENCE = 8000; // ms

function inSupabase(env: Environment, get: typeof fetch): Keep | undefined {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return undefined;
  const table = `${url.replace(/\/+$/, "")}/rest/v1/queryguard`;
  // The older kind of key is a token, and is sent as one too. The newer kind mustn't be.
  const headers = { apikey: key, "content-type": "application/json", ...(key.startsWith("eyJ") && { authorization: `Bearer ${key}` }) };

  async function rows(method: string, which: Record<string, string>, row?: object): Promise<{ version: number; data: string }[]> {
    const prefer = method === "POST" ? "return=representation,resolution=ignore-duplicates" : method === "PATCH" ? "return=representation" : "return=minimal";
    const response = await get(`${table}?${new URLSearchParams(which)}`, {
      method,
      headers: { ...headers, prefer },
      body: row && JSON.stringify(row),
      signal: AbortSignal.timeout(PATIENCE),
    });
    const text = await response.text();
    if (response.ok) return text ? JSON.parse(text) : [];
    if (/"(PGRST205|42P01)"/.test(text)) throw new NotSetUp("The database is connected, but its table isn't there yet. Run docs/supabase.sql in Supabase's SQL Editor.");
    if (response.status === 401 || response.status === 403) throw new NotSetUp("The database doesn't take the website's key. It needs the project's secret key, as SUPABASE_SECRET_KEY.");
    throw new Error(`Supabase: ${response.status} ${text.slice(0, 300)}`);
  }

  const encoded = (data: Uint8Array) => Buffer.from(data).toString("base64");
  return {
    version: async (space) => (await rows("GET", { name: `eq.${space}`, select: "version" }))[0]?.version ?? 0,
    load: async (space) => {
      const [row] = await rows("GET", { name: `eq.${space}`, select: "version,data" });
      return row && { version: row.version, data: Uint8Array.from(Buffer.from(row.data, "base64")) };
    },
    save: async (space, after, data) => {
      const saved =
        after === 0
          ? await rows("POST", { on_conflict: "name", select: "version" }, { name: space, version: 1, data: encoded(data) })
          : await rows("PATCH", { name: `eq.${space}`, version: `eq.${after}`, select: "version" }, { version: after + 1, data: encoded(data) });
      return saved.length === 1;
    },
    drop: async (space) => void (await rows("DELETE", { name: `eq.${space}` })),
  };
}

const SAVE = `
if (redis.call('HGET', KEYS[1], 'v') or '0') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[2], 'data', ARGV[3])
return 1`;

function inRedis(env: Environment, get: typeof fetch): Keep | undefined {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return undefined;

  async function redis<T>(...command: (string | number)[]): Promise<T> {
    const response = await get(url!, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(PATIENCE),
    });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (!response.ok || error) throw new Error(`Redis: ${error ?? response.status}`);
    return result;
  }

  const key = (space: string) => `queryguard:${space}`;
  return {
    version: async (space) => Number((await redis<string | null>("HGET", key(space), "v")) ?? 0),
    load: async (space) => {
      const [version, data] = await redis<(string | null)[]>("HMGET", key(space), "v", "data");
      return version && data ? { version: Number(version), data: Uint8Array.from(Buffer.from(data, "base64")) } : undefined;
    },
    save: async (space, after, data) =>
      (await redis<number>("EVAL", SAVE, 1, key(space), String(after), String(after + 1), Buffer.from(data).toString("base64"))) === 1,
    drop: async (space) => void (await redis("DEL", key(space))),
  };
}
