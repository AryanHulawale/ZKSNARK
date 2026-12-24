// Checking a proof in this browser, with snarkjs and the circuit's verification key.

import type { Groth16Proof } from "snarkjs";
import type { CircuitName } from "#core/circuit.ts";
import { checkProof } from "#core/groth16.ts";
import { get } from "./http.ts";

export type VerifyProof = (publicSignals: string[], proof: Groth16Proof) => Promise<boolean>;

const keys = new Map<CircuitName, Promise<object>>();

// The check for one circuit, once its verification key has loaded.
export async function verifyProof(circuit: CircuitName): Promise<VerifyProof> {
  let key = keys.get(circuit);
  if (!key) {
    keys.set(circuit, (key = get<object>(`/circuit/${circuit}_vkey.json`)));
    key.catch(() => keys.delete(circuit)); // download it again next time
  }
  const loaded = await key;
  return (signals, proof) => checkProof(loaded, signals, proof);
}
