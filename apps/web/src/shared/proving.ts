// Making proofs in this browser, with snarkjs. A circuit's files are fetched once and kept in
// memory while the page is open. Proofs are made one after another: each keeps every
// processor busy, and the demo has a crowd of phones in one page.

import type { CircuitName } from "#core/circuit.ts";
import { makeProof } from "#core/groth16.ts";
import type { Prove } from "#core/prover.ts";

type Files = { wasm: Uint8Array; zkey: Uint8Array };

const loaded = new Map<CircuitName, Promise<Files>>();

async function bytes(file: string): Promise<Uint8Array> {
  const response = await fetch(`/circuit/${file}`);
  if (!response.ok) throw new Error("The files for making proofs couldn't be loaded.");
  return new Uint8Array(await response.arrayBuffer());
}

export function circuitFiles(circuit: CircuitName): Promise<Files> {
  let files = loaded.get(circuit);
  if (!files) {
    files = Promise.all([bytes(`${circuit}.wasm`), bytes(`${circuit}.zkey`)]).then(([wasm, zkey]) => ({ wasm, zkey }));
    loaded.set(circuit, files);
    files.catch(() => loaded.delete(circuit)); // fetch them again next time
  }
  return files;
}

let busy: Promise<unknown> = Promise.resolve();

export const prove: Prove = async (input, circuit = "geofence") => {
  const { wasm, zkey } = await circuitFiles(circuit);
  const proof = busy.then(() => makeProof(input, wasm, zkey));
  busy = proof.catch(() => undefined);
  return proof;
};
