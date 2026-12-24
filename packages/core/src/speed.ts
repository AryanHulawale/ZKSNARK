// How fast this device is, at the most there can be to do: a full batch of 1,024 readings,
// and an area with eight corners. (Every corner costs the same whether or not it is used, so
// a circle takes as long.) Used by `npm run bench` and by the phone screen.

import type { Groth16Proof } from "snarkjs";
import { circuitInput, CIRCUITS, headcountInput, publicSignals, type CircuitInput, type CircuitName } from "./circuit.ts";
import { encodePoint, shapeWith } from "./geo.ts";
import { buildTree, hashLeaf, merkleProof, type Sample } from "./merkle.ts";
import { ENTRIES_DEPTH, TREE_DEPTH } from "./params.ts";
import { poseidon } from "./poseidon.ts";
import type { Prove } from "./prover.ts";

export type Speed = {
  readings: number; // in the batch that was sealed
  sealMs: number;
  circuits: { name: CircuitName; proveMs: number; verifyMs: number }[];
};
export type SpeedTools = {
  prove: Prove;
  verify: (circuit: CircuitName, signals: string[], proof: Groth16Proof) => Promise<boolean>;
  now: () => number; // milliseconds
  onStep?: (circuit: CircuitName, run: number) => Promise<void>; // before each proof; run 0 only loads the files
};

const SITE = { lat: 18.921984, lon: 72.834654 };
const T0 = 1_766_300_000;
const INDEX = 700; // the reading that proves it

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const rounded = (degrees: number) => Math.round(degrees * 1e6) / 1e6;

export async function measureSpeed({ prove, verify, now, onStep }: SpeedTools, runs = 3): Promise<Speed> {
  const samples: Sample[] = Array.from({ length: 2 ** TREE_DEPTH }, (_, i) => ({
    ...encodePoint(SITE.lat + ((i % 50) - 25) / 1e5, SITE.lon + ((i % 30) - 15) / 1e5),
    t: BigInt(T0 + 10 * i),
    salt: BigInt(1_000_003 * (i + 1)),
  }));
  const start = now();
  const tree = buildTree(samples.map(hashLeaf), TREE_DEPTH);
  const sealMs = now() - start;

  const around = (i: number) => ({ lat: rounded(SITE.lat + 0.002 * Math.cos((i * Math.PI) / 4)), lon: rounded(SITE.lon + 0.002 * Math.sin((i * Math.PI) / 4)) });
  const area = shapeWith(Array.from({ length: 8 }, (_, i) => around(i)));
  const window = { tStart: T0 + 10 * INDEX - 300, tEnd: T0 + 10 * INDEX + 600 };
  const claim = { root: tree.root, nonce: 123456789n, inside: true, area, window };
  const [secret, headcountId] = [987654321n, 55555n];
  const entries = buildTree(Array.from({ length: 20 }, (_, i) => (i === 7 ? poseidon([poseidon([secret]), tree.root]) : BigInt(i + 1))), ENTRIES_DEPTH);
  const headcount = { entriesRoot: entries.root, headcountId, nullifier: poseidon([secret, headcountId]), area, window };
  const path = merkleProof(tree, INDEX);
  const tasks: Record<CircuitName, { input: CircuitInput; signals: string[] }> = {
    geofence: { input: circuitInput(claim, samples[INDEX], path), signals: publicSignals(claim) },
    headcount: { input: headcountInput(headcount, secret, samples[INDEX], path, merkleProof(entries, 7)), signals: publicSignals(headcount) },
  };

  const circuits: Speed["circuits"] = [];
  for (const name of CIRCUITS) {
    const { input, signals } = tasks[name];
    const [proving, checking]: number[][] = [[], []];
    for (let run = 0; run <= runs; run += 1) {
      await onStep?.(name, run);
      const t0 = now();
      const { proof } = await prove(input, name);
      const t1 = now();
      if (run === 0) continue;
      const ok = await verify(name, signals, proof);
      if (!ok) throw new Error(`The ${name} proof didn't check out.`);
      proving.push(t1 - t0);
      checking.push(now() - t1);
    }
    circuits.push({ name, proveMs: median(proving), verifyMs: median(checking) });
  }
  return { readings: samples.length, sealMs, circuits };
}
