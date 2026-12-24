// The speed test: what is timed, and that a wrong proof can't pass for a fast one.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Groth16Proof } from "snarkjs";
import { measureSpeed, type SpeedTools } from "../packages/core/src/speed.ts";

const PROOF = {} as Groth16Proof;

// Tools that take as long as they are told to, on a clock of their own.
function slow(proving: number[], checking: number[], ok = true) {
  let clock = 0;
  const steps: string[] = [];
  const signals: string[][] = [];
  const tools: SpeedTools = {
    now: () => clock,
    prove: async () => ((clock += proving.shift()!), { proof: PROOF, publicSignals: [] }),
    verify: async (_, given) => ((clock += checking.shift()!), signals.push(given), ok),
    onStep: async (circuit, run) => void steps.push(`${circuit} ${run}`),
  };
  return { tools, steps, signals };
}

test("the middle time of each circuit's runs counts, and the first proof doesn't", async () => {
  const { tools, steps, signals } = slow([9000, 30, 10, 20, 9000, 300, 100, 200], [5, 3, 4, 50, 30, 40]);
  const speed = await measureSpeed(tools, 3);
  assert.deepEqual(speed.circuits, [
    { name: "geofence", proveMs: 20, verifyMs: 4 },
    { name: "headcount", proveMs: 200, verifyMs: 40 },
  ]);
  assert.deepEqual(steps, ["geofence 0", "geofence 1", "geofence 2", "geofence 3", "headcount 0", "headcount 1", "headcount 2", "headcount 3"]);
  assert.ok(signals.every((s) => s.length === 34), "checked against what the verifier would ask");
  assert.equal(speed.readings, 1024);
  assert.ok(speed.sealMs >= 0);
});

test("a proof that doesn't check out is an error, not a time", async () => {
  const { tools } = slow([1, 1, 1, 1], [1, 1], false);
  await assert.rejects(measureSpeed(tools, 1), /didn't check out/);
});
