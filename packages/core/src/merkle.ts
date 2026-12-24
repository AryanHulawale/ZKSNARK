// Poseidon Merkle tree over location samples, matching circuits/templates.circom.
//
// leaf = Poseidon(lat, lon, t, salt); node = Poseidon(left, right).
// Unused slots hold 0, so a batch can be committed before it is full.
// The random per-sample salt stops anyone guessing a leaf from its hash.

import { poseidon } from "./poseidon.ts";
import { letOthersWork } from "./turns.ts";

export type Sample = { lat: bigint; lon: bigint; t: bigint; salt: bigint };

export type Tree = {
  depth: number;
  layers: bigint[][]; // layers[0] = leaves, last layer = [root]
  zeros: bigint[]; // zeros[l] = hash of an empty subtree at level l
  root: bigint;
};

export type MerkleProof = { pathElements: bigint[]; pathIndices: number[] };

export function hashLeaf(s: Sample): bigint {
  return poseidon([s.lat, s.lon, s.t, s.salt]);
}

const STRETCH = 500; // hashes in one go: well under a tenth of a second on a laptop

// Builds a tree, stopping for a moment after every stretch of hashes.
function* building(leaves: readonly bigint[], depth: number): Generator<void, Tree> {
  if (leaves.length > 2 ** depth) {
    throw new RangeError(`tree capacity is ${2 ** depth} leaves, got ${leaves.length}`);
  }
  let hashed = 0;
  const zeros = [0n];
  for (let l = 0; l < depth; l++) zeros.push(poseidon([zeros[l], zeros[l]]));

  const layers = [leaves.slice()];
  for (let l = 0; l < depth; l++) {
    const below = layers[l];
    const above: bigint[] = [];
    for (let i = 0; i < below.length; i += 2) {
      above.push(poseidon([below[i], below[i + 1] ?? zeros[l]]));
      hashed += 1;
      if (hashed % STRETCH === 0) yield;
    }
    // an all-empty level still has one (empty) node so the root is defined
    layers.push(above.length ? above : [zeros[l + 1]]);
  }
  return { depth, layers, zeros, root: layers[depth][0] };
}

export function buildTree(leaves: readonly bigint[], depth: number): Tree {
  const work = building(leaves, depth);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

// The same for a list so long that it takes seconds: other work gets its turn in between.
export async function growTree(leaves: readonly bigint[], depth: number): Promise<Tree> {
  const work = building(leaves, depth);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    await letOthersWork();
  }
}

export function merkleProof(tree: Tree, index: number): MerkleProof {
  if (index < 0 || index >= tree.layers[0].length) throw new RangeError(`no leaf at index ${index}`);
  const pathElements: bigint[] = [];
  const pathIndices: number[] = [];
  let i = index;
  for (let l = 0; l < tree.depth; l++) {
    const sibling = i ^ 1;
    pathElements.push(tree.layers[l][sibling] ?? tree.zeros[l]);
    pathIndices.push(i & 1);
    i >>= 1;
  }
  return { pathElements, pathIndices };
}

export function verifyProof(leaf: bigint, proof: MerkleProof, root: bigint): boolean {
  let node = leaf;
  for (let l = 0; l < proof.pathElements.length; l++) {
    const sib = proof.pathElements[l];
    node = proof.pathIndices[l] ? poseidon([sib, node]) : poseidon([node, sib]);
  }
  return node === root;
}
