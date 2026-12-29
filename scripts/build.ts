// Compile the circuits, and make the keys that proofs are made and checked with.
//
//   npm run build               whatever is missing or out of date; what is there stays
//   npm run build -- --again    all of it, with new keys
//
// An answer can be checked only with the keys it was proved with, so a server keeps the ones
// it has: new ones are made only when somebody asks, or when a circuit has changed.
//
// The setup here has a single contributor, this computer. Whoever kept its random numbers
// could make false proofs, so where that matters the keys should come from a ceremony with
// several people, or from a proof system without a setup.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import { backupFolder, settingsOrExit } from "../apps/api/src/config.ts";
import { saveKeys } from "../apps/api/src/keyCopies.ts";
import { CIRCUITS, type CircuitName } from "../packages/core/src/circuit.ts";
import { artifacts, BUILD_DIR, COMPILER_OPTIONS, notBuilt, stampFile, stampOf } from "../packages/core/src/zk.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = path.join(ROOT, "circuits");
const PTAU_POWER = 13; // 2^13 = 8,192: the headcount circuit's constraints and public inputs just fit
const ptau = (name: string) => path.join(BUILD_DIR, `pot${PTAU_POWER}_${name}.ptau`);

function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`))));
  });
}

// circom2 can only write its outputs when the .circom file is in its working directory, so it
// runs in circuits/. On Linux it can't read anything above that either (it takes "../x" for
// "x"), so it gets a copy of circomlib in there.
const LIBRARY = path.join(BUILD_DIR, "library");
export const compilerArgs = (name: CircuitName) => [`${name}.circom`, ...COMPILER_OPTIONS, "-o", "build", "-l", "build/library"];

async function compile(name: CircuitName): Promise<void> {
  await mkdir(BUILD_DIR, { recursive: true });
  // circom2 never finishes if the folder it writes the witness program to is already there.
  await rm(path.join(BUILD_DIR, `${name}_js`), { recursive: true, force: true });
  await cp(path.join(ROOT, "node_modules/circomlib/circuits"), path.join(LIBRARY, "circomlib/circuits"), { recursive: true });
  await run(process.execPath, ["../node_modules/circom2/cli.js", ...compilerArgs(name)], SOURCES);
}

// The part of the setup every circuit shares. It takes minutes, so it is kept.
async function powersOfTau(curve: unknown): Promise<void> {
  if (existsSync(ptau("final"))) return;
  await snarkjs.powersOfTau.newAccumulator(curve, PTAU_POWER, ptau("0000"));
  await snarkjs.powersOfTau.contribute(ptau("0000"), ptau("0001"), "dev contribution", randomBytes(32).toString("hex"));
  await snarkjs.powersOfTau.preparePhase2(ptau("0001"), ptau("final"));
}

async function setup(names: readonly CircuitName[]): Promise<void> {
  const curve = await snarkjs.curves.getCurveFromName("bn128");
  try {
    await powersOfTau(curve);
    for (const name of names) {
      const { r1cs, zkey, vkey } = artifacts(name);
      const first = path.join(BUILD_DIR, `${name}_0000.zkey`);
      await snarkjs.zKey.newZKey(r1cs, ptau("final"), first);
      await snarkjs.zKey.contribute(first, zkey, "dev contribution", randomBytes(32).toString("hex"));
      await writeFile(vkey, JSON.stringify(await snarkjs.zKey.exportVerificationKey(zkey), null, 2));
      await rm(first);
      await writeFile(stampFile(name), await stampOf(name));
    }
  } finally {
    await curve.terminate();
  }
}

export const toBuild = (args: readonly string[], missing: readonly CircuitName[]): readonly CircuitName[] => (args.includes("--again") ? CIRCUITS : missing);

async function build(names: readonly CircuitName[]): Promise<void> {
  if (names.length === 0) return;
  for (const name of names) await compile(name);
  await setup(names);
}

export const ensureArtifacts = async (): Promise<void> => build(await notBuilt());

// npm test runs this first, so test files running in parallel never race to compile a circuit.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const names = toBuild(args, await notBuilt());
  if (names.length > 0) {
    const kept = saveKeys(BUILD_DIR, backupFolder(settingsOrExit()), Date.now());
    if (kept) console.log("The keys until now are kept in", kept);
    console.log("Making the circuits and their keys. This is done once, and takes a few minutes.");
  }
  await build(names);
  console.log("circuits ready:", BUILD_DIR);
}
