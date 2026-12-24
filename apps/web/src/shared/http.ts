// JSON over fetch. A server that can't be reached throws; any answer of its own comes back
// for the caller to read.

import { heard } from "./server.ts";

export type Reply<T> = { status: number; body: T; tag: string | null }; // tag: to ask for it again only if it has changed

const NO_SERVER = "Can't reach the QueryGuard server.";

export async function api<T = unknown>(
  method: "GET" | "POST",
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply<T>> {
  const response = await fetch(path, {
    method,
    headers: { ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
  }).catch(() => undefined);
  // No answer, or a proxy answering for a server that's down.
  const up = response !== undefined && !(response.status >= 502 && response.status <= 504);
  heard(up);
  if (!up) throw new Error(NO_SERVER);
  const json = response.headers.get("content-type")?.includes("json");
  return { status: response.status, body: (json ? await response.json() : null) as T, tag: response.headers.get("etag") };
}

export const httpProblem = (status: number) => `The server answered with HTTP ${status}.`;

// What a page can't open without: the body of a 200, or an error to show.
export async function get<T>(path: string, headers?: Record<string, string>): Promise<T> {
  const { status, body } = await api<T>("GET", path, { headers });
  if (status !== 200) throw new Error(httpProblem(status));
  return body;
}

export const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));
