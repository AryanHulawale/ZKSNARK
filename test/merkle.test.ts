import { test } from "node:test";
import assert from "node:assert/strict";
import { hashLeaf, buildTree, growTree, merkleProof, verifyProof } from "../packages/core/src/merkle.ts";

const samples = [
  { lat: 108_921_984n, lon: 252_834_654n, t: 1_766_300_000n, salt: 11n },
  { lat: 108_922_100n, lon: 252_834_700n, t: 1_766_300_010n, salt: 22n },
  { lat: 108_922_300n, lon: 252_834_900n, t: 1_766_300_020n, salt: 33n },
];

test("hashLeaf depends on every field, including the salt", () => {
  const base = hashLeaf(samples[0]);
  assert.notEqual(base, hashLeaf({ ...samples[0], lat: samples[0].lat + 1n }));
  assert.notEqual(base, hashLeaf({ ...samples[0], t: samples[0].t + 1n }));
  assert.notEqual(base, hashLeaf({ ...samples[0], salt: 12n }));
});

test("a proof for each leaf verifies against the tree root", () => {
  const leaves = samples.map(hashLeaf);
  const tree = buildTree(leaves, 4);
  for (let i = 0; i < leaves.length; i++) {
    const proof = merkleProof(tree, i);
    assert.equal(proof.pathElements.length, 4);
    assert.equal(verifyProof(leaves[i], proof, tree.root), true);
  }
});

test("a proof does not verify for a different leaf", () => {
  const leaves = samples.map(hashLeaf);
  const tree = buildTree(leaves, 4);
  assert.equal(verifyProof(leaves[1], merkleProof(tree, 0), tree.root), false);
});

test("changing any sample changes the root", () => {
  const leaves = samples.map(hashLeaf);
  const tree = buildTree(leaves, 4);
  const changed = [...leaves];
  changed[2] = hashLeaf({ ...samples[2], lon: samples[2].lon + 1n });
  assert.notEqual((buildTree(changed, 4)).root, tree.root);
});

test("buildTree refuses more leaves than the depth allows", () => {
  const leaves = samples.map(hashLeaf);
  assert.throws(() => buildTree(leaves, 1), /capacity/);
});

test("a tree grown in turns is the same tree, and other work gets done meanwhile", async () => {
  const leaves = Array.from({ length: 1300 }, (_, i) => BigInt(i + 1));
  let others = 0;
  const other = setInterval(() => (others += 1), 1);
  const grown = await growTree(leaves, 12);
  clearInterval(other);
  assert.ok(others > 0);
  assert.deepEqual(grown, buildTree(leaves, 12));
  assert.deepEqual(await growTree([], 4), buildTree([], 4));
  await assert.rejects(growTree(leaves, 10), /capacity/);
});
