// A hash tree over a list that only grows, as Certificate Transparency defines it (RFC
// 9162, section 2.1). A few hashes are enough to check that something is in the list, or
// that a longer list begins with all of a shorter one. This is the side that checks, in a
// browser or in Node; the server makes the proofs (logbook.ts). Hashes are base64url.

import { fromBase64url, sha256, toBase64url } from "./bytes.ts";

export type Tree = { size: number; root: string };

const HASH_BYTES = 32;

// Leaves and inner nodes are hashed with a different first byte, so that neither can pass
// for the other.
async function hashOf(first: number, ...parts: string[]): Promise<string> {
  const bytes = parts.map(fromBase64url);
  const text = new Uint8Array(1 + bytes.reduce((n, b) => n + b.length, 0));
  text[0] = first;
  let at = 1;
  for (const b of bytes) {
    text.set(b, at);
    at += b.length;
  }
  return toBase64url(await sha256(text));
}

export const leafHash = (data: string) => hashOf(0, data);

function joined(left: string, right: string): Promise<string> {
  if ([left, right].some((hash) => fromBase64url(hash).length !== HASH_BYTES)) throw new RangeError("not a hash");
  return hashOf(1, left, right);
}

const half = (n: number) => Math.floor(n / 2);
const isPowerOfTwo = (n: number) => Number.isInteger(Math.log2(n));
const areWhole = (...ns: number[]) => ns.every((n) => Number.isSafeInteger(n) && n >= 0);

// The root over some leaves, from their hashes in order.
export async function rootOver(leaves: readonly string[]): Promise<string> {
  const whole: { level: number; hash: string }[] = []; // whole subtrees, each larger than the next
  for (const leaf of leaves) {
    let next = { level: 0, hash: leaf };
    while (whole[whole.length - 1]?.level === next.level) next = { level: next.level + 1, hash: await joined(whole.pop()!.hash, next.hash) };
    whole.push(next);
  }
  let root = whole.pop()?.hash;
  while (root !== undefined && whole.length > 0) root = await joined(whole.pop()!.hash, root);
  return root ?? toBase64url(await sha256(new Uint8Array()));
}

// Whether a leaf is number `index`, from 0, of the `size` leaves under `root`. False, never
// an exception, for anything that isn't a proof of that.
export async function isIncluded(leaf: string, index: number, size: number, path: readonly string[], root: string): Promise<boolean> {
  if (!areWhole(index, size) || index >= size) return false;
  try {
    let [at, last, hash] = [index, size - 1, leaf];
    for (const beside of path) {
      if (last === 0) return false;
      if (at % 2 === 1 || at === last) {
        hash = await joined(beside, hash);
        while (at % 2 === 0 && at > 0) [at, last] = [half(at), half(last)];
      } else {
        hash = await joined(hash, beside);
      }
      [at, last] = [half(at), half(last)];
    }
    return last === 0 && hash === root;
  } catch {
    return false;
  }
}

// Whether the longer list begins with all of the shorter one.
export async function isContinued(shorter: Tree, longer: Tree, path: readonly string[]): Promise<boolean> {
  if (!areWhole(shorter.size, longer.size) || shorter.size > longer.size) return false;
  if (shorter.size === longer.size) return path.length === 0 && shorter.root === longer.root;
  if (shorter.size === 0) return path.length === 0;
  if (path.length === 0) return false;
  try {
    const [start, ...rest] = isPowerOfTwo(shorter.size) ? [shorter.root, ...path] : path;
    let [at, last] = [shorter.size - 1, longer.size - 1];
    while (at % 2 === 1) [at, last] = [half(at), half(last)];
    let [before, after] = [start, start];
    for (const beside of rest) {
      if (last === 0) return false;
      if (at % 2 === 1 || at === last) {
        before = await joined(beside, before);
        after = await joined(beside, after);
        while (at % 2 === 0 && at > 0) [at, last] = [half(at), half(last)];
      } else {
        after = await joined(after, beside);
      }
      [at, last] = [half(at), half(last)];
    }
    return last === 0 && before === shorter.root && after === longer.root;
  } catch {
    return false;
  }
}
