// Write packages/core/src/poseidonConstants.ts: circomlib's Poseidon constants, only for
// the sizes this project hashes. circomlibjs carries every size and much else, about 5 MB
// that each phone would have to download.
// Usage: node scripts/poseidon-constants.ts

import { readFile, writeFile } from "node:fs/promises";

const SIZES = [1, 2, 4]; // how many numbers go into one hash
const read = async (name: string) => JSON.parse(await readFile(new URL(`../node_modules/circomlibjs/src/${name}`, import.meta.url), "utf8"));
const { C, M } = (await read("poseidon_constants.json")) as { C: string[][]; M: string[][][] };

const hex = (values: string[]) => values.map((v) => BigInt(v).toString(16).padStart(64, "0")).join("");
const lines = SIZES.map((size) => `  ${size}: {\n    add: "${hex(C[size - 1])}",\n    mix: "${hex(M[size - 1].flat())}",\n  },`);
await writeFile(
  new URL("../packages/core/src/poseidonConstants.ts", import.meta.url),
  `// Made by scripts/poseidon-constants.ts from circomlib's published constants: don't edit.
// By how many numbers are hashed: what each round adds, and the matrix each round mixes
// with, every value 64 hex digits long.

export const CONSTANTS: Record<number, { add: string; mix: string }> = {
${lines.join("\n")}
};
`,
);
