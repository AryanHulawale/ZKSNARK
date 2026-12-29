// Prove and verify in Node, from the files in circuits/build. The browser proves with the
// same circuit files, fetched by URL.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Groth16Proof, PublicSignals } from "snarkjs";
import { CIRCUITS, type CircuitInput, type CircuitName } from "./circuit.ts";
import { checkProof, makeProof } from "./groth16.ts";

export { shutdown } from "./groth16.ts";

export const BUILD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../circuits/build");

export const artifacts = (name: CircuitName) => ({
  r1cs: path.join(BUILD_DIR, `${name}.r1cs`),
  wasm: path.join(BUILD_DIR, `${name}_js`, `${name}.wasm`),
  zkey: path.join(BUILD_DIR, `${name}.zkey`),
  vkey: path.join(BUILD_DIR, `${name}_vkey.json`),
});

// ---- whether they are there ----

// Full simplification halves the geofence circuit, and so the time a proof takes.
export const COMPILER_OPTIONS = ["--O2", "--r1cs", "--wasm"];

// What a circuit was built from. When its source or the options change, its proving key no
// longer fits, and it has to be built again.
export const stampFile = (name: CircuitName) => path.join(BUILD_DIR, `${name}.stamp`);

export async function stampOf(name: CircuitName): Promise<string> {
  const hash = createHash("sha256").update(COMPILER_OPTIONS.join(" "));
  // Without line endings, which git may change.
  for (const file of ["templates.circom", `${name}.circom`]) hash.update((await readFile(path.join(BUILD_DIR, "..", file), "utf8")).replaceAll("\r", ""));
  return hash.digest("hex");
}

// The circuits that aren't built, or were built from another source than the one here.
export async function notBuilt(): Promise<CircuitName[]> {
  const missing: CircuitName[] = [];
  for (const name of CIRCUITS) {
    const { wasm, zkey, vkey } = artifacts(name);
    const there = [wasm, zkey, vkey, stampFile(name)].every((file) => existsSync(file));
    if (!there || (await readFile(stampFile(name), "utf8")) !== (await stampOf(name))) missing.push(name);
  }
  return missing;
}

// ---- proving and checking ----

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
