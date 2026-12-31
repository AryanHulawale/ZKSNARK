// JSON over fetch. A server that can't be reached throws, and so does one that is too busy
// even after waiting; any other answer of its own comes back for the caller to read.
//
// On the public website somebody without an account has no server: theirs runs inside the
// page (local/pageServer.ts). The demo has one of its own too, wherever it runs.

import { patiently } from "#core/patience.ts";
import { heard } from "./server.ts";
import { inThisBrowser, setTrouble } from "./space.ts";

export type Reply<T> = { status: number; body: T; tag: string | null }; // tag: to ask for it again only if it has changed

const NO_SERVER = "Can't reach the QueryGuard server.";
const TOO_BUSY = "The server is busy. Try again in a minute.";

export type Call = <T = unknown>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options?: { body?: unknown; headers?: Record<string, string> },
) => Promise<Reply<T>>;

// A verifier's token is good at the server that gave it out, so its requests go there. Every
// one of them carries it.
const owners = new Map<string, Call>();
export const tokenIsFrom = (token: string, call: Call) => void owners.set(`Bearer ${token}`, call);

export const api: Call = async <T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, options: Parameters<Call>[2] = {}): Promise<Reply<T>> => {
  const owner = owners.get(options.headers?.authorization ?? "");
  if (owner) return owner<T>(method, path, options);
  if (inThisBrowser() && FROM_THE_PAGE.test(path)) {
    const reply = await (await import("../local/pageServer.ts")).thisBrowsersServer()<T>(method, path, options);
    heard(true);
    return reply;
  }
  return overNetwork<T>(method, path, options);
};

// Which map to show and the circuits' files come from the website for everybody.
const FROM_THE_PAGE = /^\/api\/(?!map$|door$)/;

// To the website's own server, whoever is asking: for signing in.
export const overNetwork: Call = async <T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, options: Parameters<Call>[2] = {}): Promise<Reply<T>> => {
  const request = {
    method,
    headers: { ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store" as const,
  };
  const response = await patiently(() => fetch(path, request)).catch(() => undefined);
  // No answer, or a proxy answering for a server that's down.
  const up = response !== undefined && !(response.status >= 502 && response.status <= 504);
  if (!inThisBrowser()) heard(up);
  if (!up) throw new Error((await messageIn(response)) ?? NO_SERVER);
  if (response.status === 429) throw new Error(TOO_BUSY);
  const json = response.headers.get("content-type")?.includes("json");
  const body: unknown = json ? await response.json() : null;
  const { error } = (body ?? {}) as { error?: unknown };
  if (error === "signed-out" || error === "no-organisation") setTrouble(error);
  return { status: response.status, body: body as T, tag: response.headers.get("etag") };
};

// What the website's own server has to say about being out of order, such as having no database.
async function messageIn(response: Response | undefined): Promise<string | undefined> {
  if (!response?.headers.get("content-type")?.includes("json")) return undefined;
  return ((await response.json().catch(() => null)) as { message?: string } | null)?.message;
}

export const httpProblem = (status: number) => `The server answered with HTTP ${status}.`;

// What a page can't open without: the body of a 200, or an error to show.
export async function get<T>(path: string, headers?: Record<string, string>, call: Call = api): Promise<T> {
  const { status, body } = await call<T>("GET", path, { headers });
  if (status !== 200) throw new Error(httpProblem(status));
  return body;
}

export const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));
