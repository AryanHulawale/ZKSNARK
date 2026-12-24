// The circuits' inputs, shared by Node and the browser (no file or network access here).
//
// A claim is everything public in a proof. Whoever checks one works the claim out for
// itself, from the question, the registered area and what the phone committed to. Nothing
// the phone says about these numbers counts, so none of them is ever sent with a proof.

import { zoneFor, type Shape } from "./geo.ts";
import type { MerkleProof, Sample } from "./merkle.ts";
import { ENTRIES_DEPTH, TREE_DEPTH } from "./params.ts";
import type { Window } from "./protocol.ts";

export const CIRCUITS = ["geofence", "headcount"] as const;
export type CircuitName = (typeof CIRCUITS)[number];

export type CircuitInput = Record<string, string | string[]>;

// "One of the readings under this root was inside this area, or outside it, in this window."
export type Claim = { root: string | bigint; nonce: bigint; inside: boolean; area: Shape; window: Window };

// "One of these entries is mine, and a reading in its batch was inside this area in this
// window. This is my one mark in this headcount."
export type HeadcountClaim = { entriesRoot: bigint; headcountId: bigint; nullifier: bigint; area: Shape; window: Window };

const text = (v: bigint | readonly bigint[]) => (typeof v === "bigint" ? `${v}` : v.map((n) => `${n}`));

function where(area: Shape, window: Window): CircuitInput {
  const { cLat, cLon, kLat, kLon, r, a, b, c } = zoneFor(area);
  const values = { cLat, cLon, kLat, kLon, r, tStart: BigInt(window.tStart), tEnd: BigInt(window.tEnd), a, b, c };
  return Object.fromEntries(Object.entries(values).map(([name, v]) => [name, text(v)]));
}

// The public inputs by name, in the order the circuits declare them.
export function publicInputs(claim: Claim | HeadcountClaim): CircuitInput {
  const rest = where(claim.area, claim.window);
  if ("nullifier" in claim) {
    return { entriesRoot: text(claim.entriesRoot), headcountId: text(claim.headcountId), nullifier: text(claim.nullifier), ...rest };
  }
  return { root: `${claim.root}`, nonce: text(claim.nonce), inside: claim.inside ? "1" : "0", ...rest };
}

// The same as one flat list, as snarkjs reports and checks them (the circuits have no outputs).
export function publicSignals(claim: Claim | HeadcountClaim): string[] {
  return Object.values(publicInputs(claim)).flat();
}

const steps = (path: MerkleProof, depth: number) => {
  if (path.pathElements.length !== depth) throw new RangeError(`Merkle path must have ${depth} levels, got ${path.pathElements.length}`);
  return [text(path.pathElements), path.pathIndices.map(String)] as [string[], string[]];
};

function reading(sample: Sample, path: MerkleProof): CircuitInput {
  const [pathElements, pathIndices] = steps(path, TREE_DEPTH);
  return { lat: text(sample.lat), lon: text(sample.lon), t: text(sample.t), salt: text(sample.salt), pathElements, pathIndices };
}

export function circuitInput(claim: Claim, sample: Sample, path: MerkleProof): CircuitInput {
  return { ...publicInputs(claim), ...reading(sample, path) };
}

export function headcountInput(claim: HeadcountClaim, secret: bigint, sample: Sample, path: MerkleProof, entry: MerkleProof): CircuitInput {
  const [entryElements, entryIndices] = steps(entry, ENTRIES_DEPTH);
  return { ...publicInputs(claim), ...reading(sample, path), secret: text(secret), entryElements, entryIndices };
}
