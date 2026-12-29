// Webhooks: a message to a verifier's own system when one of its questions has ended, so
// that the system needn't keep asking. They follow Standard Webhooks, for which most
// languages have a library that checks them: https://www.standardwebhooks.com
//
// A message says which question ended and how, and nothing about the phone. It is only the
// server's word: the proofs are in the answer itself, for whoever got the message to fetch
// and check.
//
// The server keeps each message until it has got through (store.ts); apps/api/src/hooks.ts
// sends them.

import { randomBytes } from "./bytes.ts";
import type { QueryState } from "./wire.ts";

export type HookEvent =
  | { type: "question.ended"; timestamp: string; data: { queryId: string; state: Exclude<QueryState, "waiting"> } }
  | { type: "headcount.closed"; timestamp: string; data: { headcountId: string; count: number | null } }
  | { type: "test"; timestamp: string; data: Record<string, never> };

export type HookHeaders = { "webhook-id": string; "webhook-timestamp": string; "webhook-signature": string };

// How long after a try that failed the next one comes: about three days in all.
const [MINUTE, HOUR] = [60, 3600];
export const RETRY_AFTER = [5, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 5 * HOUR, 10 * HOUR, 14 * HOUR, 20 * HOUR, 24 * HOUR];

const TOLERANCE = 300; // s: how old a message may be, so that nobody can send a copy of it later
const PREFIX = "whsec_";
const HMAC = { name: "HMAC", hash: "SHA-256" } as const;

const encode = (text: string) => new TextEncoder().encode(text);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const newHookSecret = () => `${PREFIX}${toBase64(randomBytes(32))}`;
export const newHookId = () => `msg_${[...randomBytes(16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

// The time as the messages have it.
export const isoTime = (time: number) => new Date(time * 1000).toISOString().replace(".000Z", "Z");

const keyOf = (secret: string) => crypto.subtle.importKey("raw", fromBase64(secret.slice(PREFIX.length)), HMAC, false, ["sign", "verify"]);
const signed = (id: string, time: string, body: string) => encode(`${id}.${time}.${body}`);

export async function signHook(secret: string, id: string, time: number, body: string): Promise<HookHeaders> {
  const signature = await crypto.subtle.sign(HMAC, await keyOf(secret), signed(id, `${time}`, body));
  return { "webhook-id": id, "webhook-timestamp": `${time}`, "webhook-signature": `v1,${toBase64(new Uint8Array(signature))}` };
}

// A request's headers, as Node has them or as fetch does.
export type AnyHeaders = Headers | Record<string, string | string[] | undefined>;

export type ReadHook =
  | { ok: true; id: string; event: HookEvent }
  | { ok: false; reason: "headers" | "secret" | "time" | "signature" };

// For whoever gets a message: what it says, if the server that has this secret sent it, now.
// `body` is the request's body as it came, before anything parsed it.
export async function readHook({ secret, headers, body, now }: { secret: string; headers: AnyHeaders; body: string; now: number }): Promise<ReadHook> {
  const read = (name: keyof HookHeaders) => (headers instanceof Headers ? headers.get(name) : headers[name]);
  const [id, time, signatures] = [read("webhook-id"), read("webhook-timestamp"), read("webhook-signature")];
  if (typeof id !== "string" || typeof time !== "string" || typeof signatures !== "string") return { ok: false, reason: "headers" };
  const key = await keyIn(secret);
  if (!key) return { ok: false, reason: "secret" };
  if (!(Math.abs(Number(time) - now) <= TOLERANCE)) return { ok: false, reason: "time" };
  for (const one of signatures.split(" ")) {
    const [version, signature] = one.split(",");
    if (version !== "v1" || !signature) continue;
    try {
      if (await crypto.subtle.verify(HMAC, key, fromBase64(signature), signed(id, time, body))) return { ok: true, id, event: JSON.parse(body) as HookEvent };
    } catch {
      // Not base64, or not JSON: no message of ours.
    }
  }
  return { ok: false, reason: "signature" };
}

async function keyIn(secret: string): Promise<CryptoKey | undefined> {
  if (!/^whsec_[A-Za-z0-9+/]{32,}={0,2}$/.test(secret)) return undefined;
  return keyOf(secret).catch(() => undefined);
}
