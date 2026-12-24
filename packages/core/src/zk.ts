// Prove and verify in Node, from the files in circuits/build. The browser proves with the
// same circuit files, fetched by URL.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Groth16Proof, PublicSignals } from "snarkjs";
import type { CircuitInput, CircuitName } from "./circuit.ts";
import { checkProof, makeProof } from "./groth16.ts";

export { shutdown } from "./groth16.ts";

export const BUILD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../circuits/build");

export const artifacts = (name: CircuitName) => ({
  r1cs: path.join(BUILD_DIR, `${name}.r1cs`),
  wasm: path.join(BUILD_DIR, `${name}_js`, `${name}.wasm`),
  zkey: path.join(BUILD_DIR, `${name}.zkey`),
  vkey: path.join(BUILD_DIR, `${name}_vkey.json`),
});

export async function prove(input: CircuitInput, name: CircuitName = "geofence"): Promise<{ proof: Groth16Proof; publicSignals: PublicSignals }> {
  const { wasm, zkey } = artifacts(name);
  return makeProof(input, wasm, zkey);
}

const keys = new Map<CircuitName, object>();

export async function verify(signals: PublicSignals, proof: Groth16Proof, name: CircuitName = "geofence"): Promise<boolean> {
  const key = keys.get(name) ?? (JSON.parse(await readFile(artifacts(name).vkey, "utf8")) as object);
  keys.set(name, key);
  return checkProof(key, signals, proof);
}
