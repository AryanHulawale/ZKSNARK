// snarkjs, for the browser and for Node, with two of its habits kept in check:
//
// - Its engine takes a thread and a block of memory for every processor. It starts with the
//   first call, and calls made before it is ready would each start another that never stops.
//   A page has room for about 13, so checking 14 old answers at once would hang it.
// - For every proof it asks for 2 GB of memory for circuits written in circom 1. These are
//   written in circom 2 and bring their own.

import * as snarkjs from "snarkjs";
import type { Groth16Proof, PublicSignals } from "snarkjs";
import type { CircuitInput } from "./circuit.ts";

type File = string | Uint8Array; // where it is, or what is in it
type Engine = { terminate(): Promise<void> };

let engine: Promise<Engine> | null = null;

function start(): Promise<Engine> {
  if (!engine) {
    const starting = snarkjs.curves.getCurveFromName("bn128");
    engine = starting;
    starting.catch(() => {
      if (engine === starting) engine = null; // try again next time
    });
  }
  return engine;
}

// A bundled server can't start threads, because their code is no longer in a file of its own.
// Checking a proof hardly gains from them. snarkjs has no setting for this, but it goes on
// with an engine it finds here.
export async function useOneThread(): Promise<void> {
  (globalThis as { curve_bn128?: unknown }).curve_bn128 = await snarkjs.curves.getCurveFromName("bn128", { singleThread: true });
}

export async function makeProof(input: CircuitInput, wasm: File, zkey: File): Promise<{ proof: Groth16Proof; publicSignals: PublicSignals }> {
  await start();
  return snarkjs.groth16.fullProve(input, wasm, zkey, undefined, { memorySize: 1 });
}

export async function checkProof(key: object, signals: PublicSignals, proof: Groth16Proof): Promise<boolean> {
  await start();
  return snarkjs.groth16.verify(key, signals, proof);
}

// The engine's threads keep Node running, so servers, scripts and tests call this once they
// are done. The next call starts it again.
export async function shutdown(): Promise<void> {
  const running = engine;
  engine = null;
  await (await running)?.terminate();
}
