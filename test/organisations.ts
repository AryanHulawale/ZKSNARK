// Organisations on the public website, for the tests: storage that behaves as the real one
// does, and people who sign up and ask.

import { keysFor, newPassword, plainName, type SignedIn, type Vault } from "../packages/core/src/account.ts";
import type { Keep } from "../apps/api/src/keep.ts";
import type { Spaces } from "../apps/api/src/spaces.ts";

// Storage that only takes what follows on from what it has.
export function storage() {
  const kept = new Map<string, { version: number; data: Uint8Array }>();
  let clashes = 0;
  const keep: Keep = {
    version: async (key) => kept.get(key)?.version ?? 0,
    load: async (key) => kept.get(key),
    save: async (key, after, data) => {
      if ((kept.get(key)?.version ?? 0) !== after) {
        clashes += 1;
        return false;
      }
      kept.set(key, { version: after + 1, data });
      return true;
    },
    drop: async (key) => void kept.delete(key),
  };
  return { keep, kept, clashes: () => clashes };
}

type Said = { status: number; headers: Record<string, unknown>; body: Record<string, unknown> };
export type Ask = (url: string, body?: object) => Promise<Said>;

export const sendTo =
  (spaces: Spaces, { space, session, address = "198.51.100.1" }: { space?: string; session?: string; address?: string }): Ask =>
  async (url, body) => {
    const cookie = ["theme=dark", space && `qg_organisation=${space}`, session && `qg_session=${session}`].filter(Boolean).join("; ");
    const reply = await spaces.answer({
      method: body ? "POST" : "GET",
      url,
      headers: { cookie, host: "example.vercel.app", "x-real-ip": address, "x-forwarded-proto": "https", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? Buffer.from(JSON.stringify(body)) : undefined,
    });
    return { status: reply.status, headers: reply.headers, body: JSON.parse(reply.body.toString()) as Record<string, unknown> };
  };

export const sessionOf = ({ headers }: Said) => /^qg_session=([^;]*)/.exec(String(headers["set-cookie"] ?? ""))?.[1] ?? "";

export const PASSWORD = "correct horse battery";
export const VAULT: Vault = { role: "admin", key: "qgk_test" };

// Making the keys from a password is slow on purpose, so each is made once.
const made = new Map<string, ReturnType<typeof newPassword>>();
export function passwordFor(name: string, password = PASSWORD, vault: Vault = VAULT) {
  const about = JSON.stringify([name, password, vault]);
  if (!made.has(about)) made.set(about, newPassword(name, password, vault));
  return made.get(about)!;
}

export async function signInAs(spaces: Spaces, name: string, password = PASSWORD) {
  const { auth } = await keysFor(name, password);
  return sendTo(spaces, {})("/api/account/sign-in", { name: plainName(name), auth });
}

// Somebody who has just made an organisation, and is signed in as its admin.
export async function organisation(spaces: Spaces, name: string) {
  const reply = await sendTo(spaces, {})("/api/account/sign-up", { name, organisation: `${name} Ltd`, ...(await passwordFor(name)) });
  if (reply.status !== 201) throw new Error(JSON.stringify(reply.body));
  const { me } = reply.body as SignedIn;
  const who = { space: me.space, session: sessionOf(reply) };
  return { ...who, me, ask: sendTo(spaces, who) };
}
