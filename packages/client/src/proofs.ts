// Checking proofs, one at a time and without threads: a program that has its answers can end.

import type { Groth16Proof } from "snarkjs";
import type { CircuitName } from "../../core/src/circuit.ts";
import { checkProof, useOneThread } from "../../core/src/groth16.ts";
import { keyOf } from "./keys.ts";

let engine: Promise<void> | undefined;

export const verifierOf = (circuit: CircuitName) => async (signals: string[], proof: Groth16Proof) => {
  await (engine ??= useOneThread());
  return checkProof(keyOf(circuit), signals, proof);
};
