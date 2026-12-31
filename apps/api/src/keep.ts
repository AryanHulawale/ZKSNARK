// Where the server's data lives between requests when the server itself doesn't last (on
// Vercel): each space's database file, whole and compressed, and the accounts, in Redis over
// HTTPS. Any Redis with Upstash's REST interface will do, which is what Vercel's own
// Marketplace adds. Nothing runs out by itself: an organisation is there until it is deleted.
//
// Several copies of the server may work on one space. Each version is stored only on top of
// the one it was made from, so none can overwrite what another has just written.

export interface Keep {
  version(space: string): Promise<number>; // 0 if there is nothing yet
  load(space: string): Promise<{ version: number; data: Uint8Array } | undefined>;
  save(space: string, after: number, data: Uint8Array): Promise<boolean>; // false if `after` isn't the latest any more
  drop(space: string): Promise<void>;
}

const SAVE = `
if (redis.call('HGET', KEYS[1], 'v') or '0') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[2], 'data', ARGV[3])
return 1`;

export function keepFromEnvironment(env: Record<string, string | undefined>, get: typeof fetch = fetch): Keep | undefined {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return undefined;

  async function redis<T>(...command: (string | number)[]): Promise<T> {
    const response = await get(url!, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(8000),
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
