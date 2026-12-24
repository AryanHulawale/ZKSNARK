// A real proof about the phone on the start page's plan, made and checked the way the apps
// do it. This and the prover are loaded only when somebody asks for a proof.

import { randomFieldElement } from "#core/bytes.ts";
import { circuitInput, publicSignals } from "#core/circuit.ts";
import { encodePoint } from "#core/geo.ts";
import { buildTree, hashLeaf, merkleProof } from "#core/merkle.ts";
import { TREE_DEPTH } from "#core/params.ts";
import { circuitFiles, prove } from "../shared/proving.ts";
import { verifyProof } from "../shared/proofs.ts";
import { HALL, placeAt, type Spot } from "./plan.ts";

const EVERY = 10; // s between readings, as on the phone
export const LASTS = 900;

export type Made = { text: string; seconds: number; checkMs: number };

export async function realProof(spot: Spot): Promise<Made> {
  const [verify] = await Promise.all([verifyProof("geofence"), circuitFiles("geofence")]);
  const { lat, lon } = placeAt(spot);
  const now = Math.floor(Date.now() / 1000);
  const window = { tStart: now - LASTS, tEnd: now };
  const readings = Array.from({ length: LASTS / EVERY }, (_, i) => ({
    ...encodePoint(lat, lon),
    t: BigInt(window.tStart + EVERY * i),
    salt: randomFieldElement(),
  }));

  const start = performance.now();
  const tree = buildTree(readings.map(hashLeaf), TREE_DEPTH);
  const claim = { root: tree.root, nonce: randomFieldElement(), inside: true, area: HALL, window };
  const one = Math.floor(Math.random() * readings.length); // any of them will do
  const { proof } = await prove(circuitInput(claim, readings[one], merkleProof(tree, one)));
  const made = performance.now();

  const signals = publicSignals(claim);
  if (!(await verify(signals, proof))) throw new Error("The proof didn't check out.");
  return { text: JSON.stringify({ proof, publicSignals: signals }, null, 1), seconds: (made - start) / 1000, checkMs: performance.now() - made };
}
