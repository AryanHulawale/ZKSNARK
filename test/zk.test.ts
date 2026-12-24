// How snarkjs is used: one engine for everything, and no more memory than a proof needs.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { circuitInput, publicSignals } from "#core/circuit.ts";
import { encodePoint } from "#core/geo.ts";
import { buildTree, hashLeaf, merkleProof } from "#core/merkle.ts";
import { TREE_DEPTH } from "#core/params.ts";
import { prove, shutdown, verify } from "#core/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";

before(async () => {
  await ensureArtifacts();
});
after(shutdown);

// The blocks of WebAssembly memory this thread asks for while something runs, in megabytes.
async function memoryFor(run: () => Promise<unknown>): Promise<number[]> {
  const { Memory } = WebAssembly;
  const asked: number[] = [];
  WebAssembly.Memory = class extends Memory {
    constructor(about: WebAssembly.MemoryDescriptor) {
      super(about);
      asked.push(about.initial / 16);
    }
  };
  try {
    await run();
  } finally {
    WebAssembly.Memory = Memory;
  }
  return asked;
}

const JUNK = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };

test("checking many proofs at once starts one engine, not one for each", async () => {
  await shutdown(); // nothing left over from before
  const asked = await memoryFor(() => Promise.all(Array.from({ length: 4 }, () => verify(["1"], JUNK))));
  assert.equal(asked.length, 1);
});

test("after a shutdown, the engine starts again", async () => {
  await verify(["1"], JUNK);
  await shutdown();
  assert.equal(await verify(["1"], JUNK), false);
});

test("a proof asks for no memory to speak of, once the engine is on", async () => {
  await verify(["1"], JUNK);
  const site = { lat: 18.922, lon: 72.835 };
  const sample = { ...encodePoint(site.lat, site.lon), t: 1_766_300_300n, salt: 101n };
  const tree = buildTree([hashLeaf(sample)], TREE_DEPTH);
  const claim = { root: tree.root, nonce: 7n, inside: true, area: { ...site, radiusMetres: 100 }, window: { tStart: 1_766_300_000, tEnd: 1_766_300_900 } };
  let made: Awaited<ReturnType<typeof prove>>;
  const asked = await memoryFor(async () => {
    made = await prove(circuitInput(claim, sample, merkleProof(tree, 0)));
  });
  assert.ok(asked.reduce((sum, mb) => sum + mb, 0) < 32, `it asked for ${asked.join(" and ")} MB`);
  assert.equal(await verify(publicSignals(claim), made!.proof), true);
});
