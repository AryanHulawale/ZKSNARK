// What /queryguard-client.mjs has in it, for programs written in TypeScript. Save it next to
// that file. (It is written by hand; packages/client/src/typesMatch.ts keeps the two the same.)

import type { IncomingHttpHeaders } from "node:http";

export type Options = {
  /** The server's address, such as https://location.example.com */
  server: string;
  /** The account's token. */
  token?: string;
  /** From makeKey(). Only asking takes it. */
  key?: string;
  /** The fingerprint of the admin's key. With it, not even the server can pass off other rules. */
  admin?: string;
  /** Seconds between two looks for answers: 2 */
  every?: number;
  /** How often a request is tried while the server can't be reached: 4 */
  tries?: number;
  /** Instead of Node's own, for a proxy. */
  fetch?: typeof fetch;
};

/** A string as Date reads it, such as "2026-12-29T09:00" (by this computer's clock) or "2026-12-29T09:00+05:30". */
export type Time = Date | string;
export type Circle = { lat: number; lon: number; radiusMetres: number };
export type Side = "inside" | "outside";

export type Question = {
  /** A phone's id. */
  phone: string;
  /** A zone's id. About a circle, QueryGuard answers only for a zone around it. */
  zone: string | Circle;
  from: Time;
  to: Time;
  /** Needed if the admin approved more than one. */
  purpose?: string;
  /** "inside" unless you say "outside" */
  side?: Side;
  /** To ask about each of so many equal parts of the time, up to 12. */
  parts?: number;
  /** Seconds the phone has to answer, up to 600. */
  within?: number;
};
export type HeadcountQuestion = { zone: string; from: Time; to: Time; purpose?: string; within?: number };

/**
 * - waiting: no answer yet
 * - proved: it was there (or, asked so, it was elsewhere), and the proofs hold
 * - wider: proved only for `zone`, a wider one than was asked about
 * - denied: the proofs hold, but the readings behind them aren't good enough
 * - refused: QueryGuard on the phone didn't let the question through
 * - no-proof: no proof came. Nobody can tell whether it wasn't there or didn't answer
 * - invalid: the server sent something that doesn't hold
 */
export type State = "waiting" | "proved" | "wider" | "denied" | "refused" | "no-proof" | "invalid";
export type Zone = { id: string; name: string };
export type Period = { from: Date; to: Date };
export type Finding = "jump" | "glide" | "too-precise" | "coarse" | "gaps" | "clock-off" | "late" | "simulated";
export type Rating = { level: "high" | "medium" | "low"; score: number; findings: Finding[] };

export type Answer = Period & {
  id: string;
  phone: string;
  state: State;
  /** A sentence, where there is more to say than the state does. */
  reason: string | null;
  refusal: "over-budget" | "no-zone" | "too-narrow" | null;
  /** The one in the rules that the answer is about. */
  zone: Zone | null;
  side: Side;
  parts: number;
  purpose: string;
  /** When the proofs show it, for each part of the time. */
  seen: Period[];
  askedAt: Date;
  answeredAt: Date | null;
  /** When the phone's time to answer ends, or ended. */
  until: Date;
  rating: Rating | null;
};

export type Headcount = Period & {
  id: string;
  state: "open" | "closed" | "invalid";
  reason: string | null;
  zone: Zone | null;
  /** At least so many. None while it is open, and if there were too few to say. */
  count: number | null;
  /** How many could have been counted. */
  phones: number;
  until: Date;
};

export type Account = { id: string; name: string; organisation: string; key: string | null; approvedUntil: Date | null; purposes: string[] };
export type ZoneInRules = Zone & Circle & { corners?: { lat: number; lon: number }[]; needsCode: boolean };
export type Rules = {
  /** The fingerprint of the key that signs them. */
  admin: string;
  edition: number;
  /** Who runs the server, by its own word. */
  organisation: string | null;
  contact: string | null;
  zones: ZoneInRules[];
  /** About one phone, for all of an organisation. */
  questionsPerDay: number;
  /** How far back phones can answer. */
  phonesRememberHours: number;
  answersKeptDays: number;
};
export type Phone = { id: string; since: Date; used: number; left: number; nextAt: Date | null; invitation: string | null };
export type Webhook = { url: string; madeAt: Date; lastAt: Date | null; lastResult: string | null; failingSince: Date | null; stoppedAt: Date | null; waiting: number };

/** One answer with everything it takes to check it. JSON.stringify() it. */
export type Receipt = { format: "queryguard/receipt/v1"; made: number; result: object; edition: object; log?: object };
export type CheckedReceipt =
  | { holds: true; answer: Answer; askedBy: { id: string; name: string; organisation: string }; admin: string; onRecord: Date | null }
  | { holds: false; reason: string };

export type HookEvent =
  | { type: "question.ended"; timestamp: string; data: { queryId: string; state: "proved" | "denied" | "refused" | "no-proof" } }
  | { type: "headcount.closed"; timestamp: string; data: { headcountId: string; count: number | null } }
  | { type: "test"; timestamp: string; data: Record<string, never> };
export type ReadHook = { ok: true; id: string; event: HookEvent } | { ok: false; reason: "headers" | "secret" | "time" | "signature" };

export class QueryGuardError extends Error {
  constructor(reason: string, message: string, status?: number | null);
  /** A word for the program, such as "not-approved". The message says it in a sentence. */
  readonly reason: string;
  readonly status: number | null;
}

export class QueryGuard {
  constructor(options: Options);
  /** The account, whether the admin has approved its key, and what for. */
  account(): Promise<Account>;
  /** Sends in the public half of the key, and gives back its fingerprint for the admin to compare. */
  submitKey(): Promise<string>;
  rules(): Promise<Rules>;
  /** The phones that let this account ask, the first one first. */
  phones(): Promise<Phone[]>;
  /** An invitation for one person: give them the link, and keep the code for phonesOf(). */
  invitation(): Promise<{ code: string; link: string }>;
  /** The phone of each invitation that was taken up, by its code. */
  phonesOf(codes: readonly string[]): Promise<Map<string, string>>;
  /** Asks one phone. The answer comes later. */
  ask(question: Question): Promise<Answer>;
  /** How a question stands now. */
  answer(id: string): Promise<Answer>;
  /** The answer once there is one: at the latest a moment after `until`. */
  wait(id: string): Promise<Answer>;
  /** Earlier answers, newest first: all the server still has, or those about a time. */
  answers(about?: { from?: Time; to?: Time }): AsyncGenerator<Answer, void, undefined>;
  receipt(id: string): Promise<Receipt>;
  /** Asks how many phones were in a zone, and none of them which it is. */
  askHeadcount(question: HeadcountQuestion): Promise<Headcount>;
  headcount(id: string): Promise<Headcount>;
  waitHeadcount(id: string): Promise<Headcount>;
  webhook(): Promise<Webhook | null>;
  /** The secret is only told here. readHook() takes it. */
  setWebhook(url: string): Promise<{ webhook: Webhook; secret: string }>;
  removeWebhook(): Promise<void>;
  /** "200", or what went wrong. */
  testWebhook(): Promise<string>;
}

/** A new key for a program. Keep it secret, like a password. */
export function makeKey(): Promise<string>;
/** What a message to your webhook says, if this server sent it, just now. `body` is the request's body as it came. */
export function readHook(message: { secret: string; headers: Headers | IncomingHttpHeaders; body: string }): Promise<ReadHook>;
/** Whether the answer in a receipt holds, whoever passed it on. */
export function checkReceipt(receipt: string | Receipt, options?: { admin?: string }): Promise<CheckedReceipt>;
