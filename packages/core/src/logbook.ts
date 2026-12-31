// The server's side of the audit log: the hash tree over its entries, and the key that signs
// how far it has come. See audit.ts for what the log is for, and log.ts for how it is checked.
// It works in Node and in a browser, where the demo runs a server of its own.

import { fromBase64url, randomBytes, toBase64url as text } from "./bytes.ts";
import { headMessage, type LogHead, type SignedHead } from "./log.ts";
import { sha256Now } from "./sha256.ts";

// ---------------- the tree (hashTree.ts checks what this makes) ----------------

const LEAF = Uint8Array.of(0);
const NODE = Uint8Array.of(1);

export const textHash = (value: string) => text(sha256Now(new TextEncoder().encode(value))); // like hashText() in audit.ts, but at once
export const newSalt = () => text(randomBytes(16));

// The hash over the 2^level leaves that start at place * 2^level. Asked for whole ones only.
export type Nodes = (level: number, place: number) => Uint8Array;

// The largest power of two below n: where a list of n is cut in two.
function cut(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

function over(nodes: Nodes, from: number, to: number): Uint8Array {
  const n = to - from;
  const level = Math.log2(n);
  if (Number.isInteger(level)) return nodes(level, from / n);
  const middle = from + cut(n);
  return nodeOf(over(nodes, from, middle), over(nodes, middle, to));
}

export const rootOf = (nodes: Nodes, size: number) => text(size === 0 ? sha256Now() : over(nodes, 0, size));

// The hashes that lead from leaf `index` to the root over the first `size` leaves.
export function inclusionPath(nodes: Nodes, index: number, size: number): string[] {
  const path: string[] = [];
  let [from, to] = [0, size];
  while (to - from > 1) {
    const middle = from + cut(to - from);
    if (index < middle) {
      path.unshift(text(over(nodes, middle, to)));
      to = middle;
    } else {
      path.unshift(text(over(nodes, from, middle)));
      from = middle;
    }
  }
  return path;
}

// The hashes that show that the first `to` leaves begin with the first `from`.
export function growthPath(nodes: Nodes, from: number, to: number): string[] {
  const path: string[] = [];
  let [start, end] = [0, to];
  if (from === 0) return path;
  while (from !== end) {
    const middle = start + cut(end - start);
    if (from <= middle) {
      path.unshift(text(over(nodes, middle, end)));
      end = middle;
    } else {
      path.unshift(text(over(nodes, start, middle)));
      start = middle;
    }
  }
  return start === 0 ? path : [text(over(nodes, start, end)), ...path]; // whoever checks has the root if it is the whole left side
}

// A tree over a list that is all there.
export function treeOver(leaves: readonly string[]): { root: string; nodes: Nodes } {
  const levels: Uint8Array[][] = [leaves.map(fromBase64url)];
  for (let below = levels[0]; below.length > 1; below = levels[levels.length - 1]) {
    levels.push(Array.from({ length: Math.floor(below.length / 2) }, (_, i) => nodeOf(below[2 * i], below[2 * i + 1])));
  }
  const nodes: Nodes = (level, place) => levels[level][place];
  return { root: rootOf(nodes, leaves.length), nodes };
}

export const leafOf = (data: string) => sha256Now(LEAF, fromBase64url(data));
export const nodeOf = (left: Uint8Array, right: Uint8Array) => sha256Now(NODE, left, right);

// ---------------- the key ----------------

// The public half in the form device.ts uses, the private one as PKCS #8, both base64url.
export type LogKey = { publicKey: string; privateKey: string };

const KEY = { name: "ECDSA", namedCurve: "P-256" } as const;

export async function makeLogKey(): Promise<LogKey> {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(KEY, true, ["sign", "verify"]);
  const [point, pkcs8] = await Promise.all([crypto.subtle.exportKey("raw", publicKey), crypto.subtle.exportKey("pkcs8", privateKey)]);
  return { publicKey: text(new Uint8Array(point)), privateKey: text(new Uint8Array(pkcs8)) };
}

export async function signHead(privateKey: string, head: LogHead): Promise<SignedHead> {
  const key = await crypto.subtle.importKey("pkcs8", fromBase64url(privateKey), KEY, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(headMessage(head)));
  return { ...head, signature: text(new Uint8Array(signature)) };
}
