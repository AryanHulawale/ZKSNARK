// Anonymous headcounts: at least how many phones were in a registered zone at some moment
// of a time that is over, and nothing about which phones.
//
// A phone that agrees to be counted has a secret number, and gives the server a hash of it,
// its member number. When a verifier asks for a headcount, the server lists every batch that
// could count in it, each as a hash of its phone's member number and its root. A phone that
// was there proves that one of the entries is its own and that a reading in that batch was in
// the zone in that time, without saying which entry (circuits/headcount.circom). The proof
// leaves the phone at a random moment, with no name, key or signature.
//
// With the proof goes a mark, a hash of the secret and the headcount's id: always the same
// one, so a phone counts once, and another in every headcount, so nobody can tell that two
// marks are the same phone's. The id is a hash of all that was asked, so a verifier can't
// give two headcounts the same one.
//
// A small number could point at somebody, and so could "all of them". Below LEAST_SHOWN
// nothing is shown, and the number shown stays SPARE short of the phones that could count.
//
// The window isn't clipped to a batch's signed span, as it is for a question: the proof
// can't say which batch it is. A phone gains nothing by that, since a batch is only on the
// list if its span reaches into the window.
//
// What it doesn't hide: the server could still tell a phone from its network address when
// the mark arrives, and it makes the list, so a dishonest one could fill it up with entries
// of its own. One person with two phones counts twice.

import type { Groth16Proof } from "snarkjs";
import { fromBase64url, sha256, toBase64url } from "./bytes.ts";
import type { HeadcountClaim } from "./circuit.ts";
import { verifySignature, type DeviceKeys } from "./device.ts";
import { shapeText, type Shape } from "./geo.ts";
import { assess, isLate, taints, type Integrity, type Level } from "./integrity.ts";
import { ENTRIES_DEPTH } from "./params.ts";
import { FIELD, poseidon } from "./poseidon.ts";
import { effectiveWindow, type Span, type Window } from "./protocol.ts";

export const LEAST_SHOWN = 5;
export const SPARE = 2;
export const FEWEST_PHONES = LEAST_SHOWN + SPARE; // with fewer that could count, there'd be nothing to show
export const MOST_ENTRIES = 2 ** ENTRIES_DEPTH;
// From one phone: more than one that seals each minute has in a day, the longest time there
// is to ask about. Without this, a single phone could fill the list and keep out the rest.
export const MOST_FROM_ONE = 2000;
export const OPEN_SECONDS = { min: 60, max: 3600 } as const; // how long phones have to be counted
export const WINDOW_SECONDS = { min: 300, max: 24 * 3600 } as const; // how much time one may ask about

export type Headcount = Window & {
  verifierId: string;
  zone: Shape; // exactly a registered one
  purpose: string;
  issuedAt: number; // by the verifier's clock
  closesAt: number;
};
export type SignedHeadcount = Headcount & { headcountId: string; signature: string };

// One phone, counted. The nullifier is its mark.
export type Mark = { nullifier: string; proof: Groth16Proof };

// ---------------- what the verifier signs ----------------

export function headcountMessage(h: Headcount): string {
  return ["queryguard/headcount/v1", h.verifierId, shapeText(h.zone), JSON.stringify(h.purpose), h.tStart, h.tEnd, h.issuedAt, h.closesAt].join("\n");
}

// The first 248 bits of a SHA-256 hash: as many as fit the circuit, and too many to find two
// headcounts that share them.
export async function headcountIdOf(h: Headcount): Promise<string> {
  return toBase64url((await sha256(new TextEncoder().encode(headcountMessage(h)))).subarray(0, 31));
}

export async function signHeadcount(keys: Pick<DeviceKeys, "sign">, h: Headcount): Promise<SignedHeadcount> {
  return { ...h, headcountId: await headcountIdOf(h), signature: await keys.sign(headcountMessage(h)) };
}

// Whether this verifier signed exactly this headcount, and the id is its own. False, never an
// exception, for anything malformed.
export async function verifyHeadcount(publicKey: string, h: SignedHeadcount): Promise<boolean> {
  try {
    return h.headcountId === (await headcountIdOf(h)) && (await verifySignature(publicKey, headcountMessage(h), h.signature));
  } catch {
    return false;
  }
}

const within = (n: number, { min, max }: { min: number; max: number }) => n >= min && n <= max;

// Whether the time asked about is over, and neither too short nor too long.
export function windowFits(h: Headcount): boolean {
  const whole = Number.isSafeInteger(h.tStart) && Number.isSafeInteger(h.tEnd);
  return whole && within(h.tEnd - h.tStart + 1, WINDOW_SECONDS) && h.tEnd <= h.issuedAt;
}

export function openFits(h: Headcount): boolean {
  return Number.isSafeInteger(h.closesAt) && within(h.closesAt - h.issuedAt, OPEN_SECONDS);
}

// ---------------- what a phone signs to be counted ----------------

// `member` is null to be left out from now on.
export type Member = { deviceId: string; member: string | null; time: number };
export type SignedMember = Member & { signature: string };

export function memberMessage(m: Member): string {
  return ["queryguard/member/v1", m.deviceId, m.member ?? "none", m.time].join("\n");
}

// ---------------- the numbers in the proof ----------------

// A number the circuit can hold, written the one way it can be. (A larger one could stand for
// the same number there.)
export const isField = (text: string): boolean => /^(0|[1-9]\d{0,77})$/.test(text) && BigInt(text) < FIELD;

export function fieldOf(headcountId: string): bigint {
  return fromBase64url(headcountId).reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);
}

export const memberOf = (secret: bigint): bigint => poseidon([secret]);
export const entryOf = (member: bigint, root: bigint): bigint => poseidon([member, root]);
export const nullifierFor = (secret: bigint, headcountId: string): bigint => poseidon([secret, fieldOf(headcountId)]);

export function headcountClaim(h: SignedHeadcount, entriesRoot: bigint, nullifier: bigint): HeadcountClaim {
  return { entriesRoot, headcountId: fieldOf(h.headcountId), nullifier, area: h.zone, window: { tStart: h.tStart, tEnd: h.tEnd } };
}

// ---------------- what counts, and what is shown ----------------

// Of one phone's batches, those that count: they reach into the time asked about, are rated
// High, came in time, and aren't within an hour of one rated Low. The gate would let these
// through for a question too, without a step-up, and there is nobody to ask for one here.
export function batchesThatCount<T extends Span & { integrity: Integrity; receivedAt: number }>(window: Window, batches: readonly T[]): T[] {
  const rated = (level: Level) => batches.filter((b) => assess(b.integrity).level === level);
  const low = rated("low");
  return rated("high").filter((b) => {
    const time = effectiveWindow(window, b);
    return time !== undefined && !isLate(b) && !low.some((l) => taints(l, time));
  });
}

// How many phones the verifier is told of; null if they are too few to say.
export function shownCount(count: number, phones: number): number | null {
  const shown = Math.min(count, phones - SPARE);
  return shown >= LEAST_SHOWN ? shown : null;
}
