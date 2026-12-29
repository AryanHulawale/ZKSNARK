// The keys that proofs are checked with, put into the client file for programs as it is
// handed out. They are this server's own, made on its first start (scripts/build.ts) or put
// back from a copy, so the website's build can't know them.

import { readFileSync } from "node:fs";
import path from "node:path";
import { CIRCUITS } from "../../../packages/core/src/circuit.ts";
import { BUILD_DIR } from "../../../packages/core/src/zk.ts";

export const CLIENT = "queryguard-client.mjs";
export const NO_KEYS = '"the keys of the server that hands this out"'; // stands for them in the built file

export function clientWithKeys(text: string, circuitDir = BUILD_DIR): string {
  const keys = Object.fromEntries(CIRCUITS.map((name) => [name, JSON.parse(readFileSync(path.join(circuitDir, `${name}_vkey.json`), "utf8")) as object]));
  return text.replace(NO_KEYS, () => JSON.stringify(keys));
}
