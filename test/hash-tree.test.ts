// The hash tree over the audit log: the server's side makes proofs (logbook.ts), and a
// browser checks them (hashTree.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { fromBase64url, toBase64url } from "../packages/core/src/bytes.ts";
import { isContinued, isIncluded, leafHash, rootOver } from "../packages/core/src/hashTree.ts";
import { growthPath, inclusionPath, treeOver } from "../packages/core/src/logbook.ts";

const base64url = (hex: string) => toBase64url(Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16)));

// The test vectors that Certificate Transparency's own code has carried since RFC 6962.
const VECTORS: [data: string, root: string][] = [
  ["", "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d"],
  ["00", "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125"],
  ["10", "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77"],
  ["2021", "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7"],
  ["3031", "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4"],
  ["40414243", "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef"],
  ["5051525354555657", "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c"],
  ["606162636465666768696a6b6c6d6e6f", "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328"],
];
const EMPTY = base64url("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

const leaves = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => leafHash(toBase64url(Uint8Array.of(i, 7)))));

test("the tree is the one Certificate Transparency defines", async () => {
  const hashes = await Promise.all(VECTORS.map(([data]) => leafHash(base64url(data))));
  assert.equal(await rootOver([]), EMPTY);
  for (const [i, [, root]] of VECTORS.entries()) {
    const list = hashes.slice(0, i + 1);
    assert.equal(await rootOver(list), base64url(root), `${i + 1} leaves, in a browser`);
    assert.equal(treeOver(list).root, base64url(root), `${i + 1} leaves, on the server`);
  }
});

test("every leaf of every size can be shown to be in its place, and nowhere else", async () => {
  for (const size of [1, 2, 3, 4, 5, 7, 8, 9, 16, 21]) {
    const list = await leaves(size);
    const tree = treeOver(list);
    for (const [i, leaf] of list.entries()) {
      const path = inclusionPath(tree.nodes, i, size);
      assert.ok(path.length <= Math.ceil(Math.log2(size)), "a proof is short");
      assert.equal(await isIncluded(leaf, i, size, path, tree.root), true, `${i} of ${size}`);
      if (size === 1) continue;
      const other = list[(i + 1) % size];
      assert.equal(await isIncluded(other, i, size, path, tree.root), false, "another leaf");
      assert.equal(await isIncluded(leaf, (i + 1) % size, size, path, tree.root), false, "another place");
      assert.equal(await isIncluded(leaf, i, size, path.slice(1), tree.root), false, "a shorter path");
      assert.equal(await isIncluded(leaf, i, size, [...path, path[0]], tree.root), false, "a longer path");
      assert.equal(await isIncluded(leaf, i, size, [other, ...path.slice(1)], tree.root) && other !== path[0], false, "another hash on the way");
      assert.equal(await isIncluded(leaf, i, size, path, EMPTY), false, "another root");
    }
  }
});

test("a longer list can be shown to begin with every shorter one", async () => {
  const list = await leaves(21);
  const tree = treeOver(list);
  for (let to = 0; to <= list.length; to += 1) {
    const longer = { size: to, root: treeOver(list.slice(0, to)).root };
    for (let from = 0; from <= to; from += 1) {
      const shorter = { size: from, root: treeOver(list.slice(0, from)).root };
      const path = growthPath(tree.nodes, from, to);
      assert.equal(await isContinued(shorter, longer, path), true, `${from} to ${to}`);
      if (from === 0 || from === to) {
        assert.deepEqual(path, []);
        continue;
      }
      assert.equal(await isContinued({ ...shorter, root: EMPTY }, longer, path), false, "another beginning");
      assert.equal(await isContinued(shorter, { ...longer, root: EMPTY }, path), false, "another end");
      assert.equal(await isContinued(shorter, longer, path.slice(0, -1)), false, "a shorter path");
      assert.equal(await isContinued(shorter, longer, [...path, path[0]]), false, "a longer path");
      assert.equal(await isContinued(shorter, longer, []), false, "no path");
      assert.equal(await isContinued(longer, shorter, path), false, "the wrong way round");
    }
  }
});

test("a list with one leaf changed doesn't pass for a longer one", async () => {
  const list = await leaves(13);
  const forged = treeOver(list.map((leaf, i) => (i === 3 ? list[4] : leaf)));
  for (let from = 4; from < 13; from += 1) {
    const seen = { size: from, root: treeOver(list.slice(0, from)).root };
    assert.equal(await isContinued(seen, { size: 13, root: forged.root }, growthPath(forged.nodes, from, 13)), false, `${from}`);
  }
  const before = { size: 3, root: treeOver(list.slice(0, 3)).root };
  assert.equal(await isContinued(before, { size: 13, root: forged.root }, growthPath(forged.nodes, 3, 13)), true, "whoever only saw what came before can't tell");
});

test("nonsense is no proof, and no error either", async () => {
  const [leaf] = await leaves(1);
  for (const [index, size] of [[-1, 1], [1, 1], [0, 0], [0.5, 2], [0, Number.NaN], [Number.MAX_VALUE, Number.MAX_VALUE]]) {
    assert.equal(await isIncluded(leaf, index, size, [], leaf), false, `${index} of ${size}`);
  }
  assert.equal(await isIncluded(leaf, 0, 2, ["not a hash!"], leaf), false);
  assert.equal(await isIncluded(leaf, 0, 2, ["AAAA"], leaf), false);
  assert.equal(await isContinued({ size: 1, root: leaf }, { size: 2, root: leaf }, ["not a hash!"]), false);
  assert.equal(await isContinued({ size: Number.NaN, root: leaf }, { size: 2, root: leaf }, [leaf]), false);
  assert.equal(fromBase64url(leaf).length, 32);
});
