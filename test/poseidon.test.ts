// The project's own Poseidon against circomlibjs, whose hashes match the circuit's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPoseidon } from "circomlibjs";
import { FIELD, poseidon } from "../packages/core/src/poseidon.ts";
import { randomFieldElement } from "../packages/core/src/bytes.ts";

test("hashes of 1, 2 and 4 numbers are the ones circomlib makes", async () => {
  const theirs = await buildPoseidon("bn128");
  for (const size of [1, 2, 4]) {
    const edges = [Array(size).fill(0n), Array(size).fill(1n), Array(size).fill(FIELD - 1n)] as bigint[][];
    const random = Array.from({ length: 20 }, () => Array.from({ length: size }, randomFieldElement));
    for (const inputs of [...edges, ...random]) {
      assert.equal(poseidon(inputs), theirs.F.toObject(theirs(inputs)), inputs.join());
    }
  }
});

test("a hash everyone can look up", () => {
  assert.equal(poseidon([1n, 2n]), 7853200120776062878684798364095072458815029376092732009249414926327459813530n);
});

test("other sizes, and numbers outside the field, are refused", () => {
  assert.throws(() => poseidon([]), RangeError);
  assert.throws(() => poseidon([1n, 2n, 3n]), RangeError);
  assert.throws(() => poseidon([1n, FIELD]), RangeError);
  assert.throws(() => poseidon([-1n]), RangeError);
});
