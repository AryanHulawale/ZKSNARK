// Messages shared by the verifier, the phone and the server.

import type { Groth16Proof } from "snarkjs";
import { digestId } from "./bytes.ts";
import { verifySignature, type DeviceKeys } from "./device.ts";
import { bigFromJson, shapeText, type Shape } from "./geo.ts";
import type { OpenedCode } from "./siteCode.ts";

export type Window = { tStart: number; tEnd: number }; // Unix seconds, inclusive
export type Span = { tFrom: number; tTo: number };

export const SIDES = ["inside", "outside"] as const;
export type Side = (typeof SIDES)[number];

// A question as its verifier asks it: was the phone inside this area (or outside it) at
// some moment of the window or, with several parts, at some moment of each of that many
// equal parts of it? `zone` is the area asked about; QueryGuard, on the phone, picks the
// registered zone it is answered for.
export type Question = Window & {
  verifierId: string;
  deviceId: string;
  zone: Shape;
  side: Side;
  parts: number;
  purpose: string; // why the verifier asks: one of those the registry approves it for
  nonce: bigint; // fresh per question, made by the verifier; the proof is bound to it
  issuedAt: number; // by the verifier's clock
  expiresAt: number;
};

export const MAX_PARTS = 12;
export const MIN_PART_SECONDS = 60; // a phone seals about one batch a minute

export function partsFit(w: Window, parts: number): boolean {
  if (parts === 1) return true;
  return Number.isInteger(parts) && parts > 1 && parts <= MAX_PARTS && (w.tEnd - w.tStart + 1) / parts >= MIN_PART_SECONDS;
}

// The window cut into equal parts: each second is in exactly one of them.
export function partsOf(w: Window, parts: number): Window[] {
  const seconds = w.tEnd - w.tStart + 1;
  const start = (i: number) => w.tStart + Math.floor((i * seconds) / parts);
  return Array.from({ length: parts }, (_, i) => ({ tStart: start(i), tEnd: start(i + 1) - 1 }));
}

// A question on its way to a phone: signed by the verifier, under an id that comes from
// the question itself.
export type Query = Question & {
  queryId: string;
  signature: string;
  // Its place in the server's one numbering of this phone's batches and questions, as the
  // phone's inbox gives it: the phone answers only from batches numbered before it.
  seq?: number;
};

export const MAX_NONCE = 2n ** 248n; // always below the circuit's field size

// The exact text a verifier signs. The zone is written in the circuit's own whole
// numbers, so whoever signs or checks it writes the same text. The purpose is written as
// JSON, so no line break in it can pass for another field.
export function questionMessage(q: Question): string {
  const about = [shapeText(q.zone), q.side, q.parts, JSON.stringify(q.purpose), q.tStart, q.tEnd];
  return ["queryguard/question/v2", q.verifierId, q.deviceId, ...about, q.nonce, q.issuedAt, q.expiresAt].join("\n");
}

// A question's id is a hash of the text its verifier signs. The phone signs its answers
// over this id, so an answer can't be moved to a question that says something else.
export function questionId(q: Question): Promise<string> {
  return digestId(new TextEncoder().encode(questionMessage(q)));
}

export async function signQuestion(keys: Pick<DeviceKeys, "sign">, q: Question): Promise<Query> {
  return { ...q, queryId: await questionId(q), signature: await keys.sign(questionMessage(q)) };
}

// Whether this verifier signed exactly this question, and the id is its own. False, never
// an exception, for anything malformed.
export async function verifyQuestion(publicKey: string, q: Query): Promise<boolean> {
  try {
    if (!SIDES.includes(q.side) || !partsFit(q, q.parts)) return false;
    return q.queryId === (await questionId(q)) && (await verifySignature(publicKey, questionMessage(q), q.signature));
  } catch {
    return false;
  }
}

// A question on the wire: JSON has no big integers, so the nonce is a decimal string.
export type QueryJson = Omit<Query, "nonce"> & { nonce: string };

// The parts of a question and nothing else, whatever else the object carries.
function onlyQuery<T extends Query | QueryJson>(q: T): Omit<T, "nonce"> {
  const { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, issuedAt, expiresAt, signature, seq } = q;
  const only = { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, issuedAt, expiresAt, signature };
  return (seq === undefined ? only : { ...only, seq }) as Omit<T, "nonce">;
}

export function queryToJson(q: Query): QueryJson {
  return { ...onlyQuery(q), nonce: `${q.nonce}` };
}

export function queryFromJson(j: QueryJson): Query {
  return { ...onlyQuery(j), nonce: bigFromJson(j.nonce, "nonce") };
}

// Why QueryGuard refused a question. Each follows from the signed registry and the
// verifier's own earlier questions and answers, so telling it gives nothing away.
export const REFUSALS = ["over-budget", "no-zone", "too-narrow"] as const;
export type RefusalReason = (typeof REFUSALS)[number];

// A proof from the batch `root`.
export type RootProof = { root: string; proof: Groth16Proof };

// `zoneId` is the registered zone the answer is about: the one asked about, or a wider one
// around it. There is one proof for each part of the question, in order. `stepUp` names
// the fresh batch behind a step-up, when the gate needs one; `site` opens the witness of a
// batch with a site code, when the zone has a site key.
export type ProofResponse = {
  kind: "proof";
  queryId: string;
  zoneId: string;
  proofs: RootProof[];
  stepUp?: string;
  site?: OpenedCode;
  signature: string;
};
export type DeclineResponse = { kind: "decline"; queryId: string; signature: string };
export type RefuseResponse = { kind: "refuse"; queryId: string; reason: RefusalReason; signature: string };
export type PhoneResponse = ProofResponse | DeclineResponse | RefuseResponse;

// A proof may only use readings from inside BOTH the question's window and the span the
// phone signed for that batch. Both sides compute the window this way; the server then
// verifies the proof against it, so a reading hidden outside the signed span is useless.
export function effectiveWindow(w: Window, s: Span): Window | undefined {
  const tStart = Math.max(w.tStart, s.tFrom);
  const tEnd = Math.min(w.tEnd, s.tTo);
  return tStart <= tEnd ? { tStart, tEnd } : undefined;
}

// The exact text a phone signs for each kind of response. A proof's covers its zone, every
// proof, the fresh batch behind a step-up and the site code (those lines are empty without
// one), so nobody can swap or drop any of them.
export function proofMessage(r: Omit<ProofResponse, "signature">): string {
  const points = ({ proof }: RootProof) => [...proof.pi_a, ...proof.pi_b.flat(), ...proof.pi_c].join(",");
  const proofs = r.proofs.map((p) => `${p.root} ${points(p)}`);
  const site = r.site ? [r.site.root, r.site.slot, r.site.code, r.site.salt].join(" ") : "";
  return ["queryguard/response/v4", r.queryId, "proof", r.zoneId, proofs.length, ...proofs, r.stepUp ?? "", site].join("\n");
}

export function declineMessage(queryId: string): string {
  return ["queryguard/response/v1", queryId, "decline"].join("\n");
}

export function refuseMessage(queryId: string, reason: RefusalReason): string {
  return ["queryguard/response/v1", queryId, "refuse", reason].join("\n");
}

// What the phone signs to read its own inbox. The time keeps a copied request from
// working for more than a minute.
export function inboxMessage(deviceId: string, time: number): string {
  return ["queryguard/inbox/v1", deviceId, time].join("\n");
}

// The same for the rest of what a phone asks the server about itself: what the log says
// about it, everything the server has, and to have that erased.
export type OwnRequest = "log" | "data" | "erase";
export function ownMessage(what: OwnRequest, deviceId: string, time: number): string {
  return ["queryguard/own/v1", what, deviceId, time].join("\n");
}

// What the authorizer signs for each request the admin console makes: the request line,
// the time and the body, so a copied signature can't be used for anything else.
export function adminMessage(method: string, url: string, time: number, body?: unknown): string {
  return ["queryguard/admin/v1", `${method} ${url}`, time, body === undefined ? "" : JSON.stringify(body)].join("\n");
}
