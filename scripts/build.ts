// Compile the circuits and run a LOCAL DEVELOPMENT trusted setup.
//
// The setup here has a single contributor with random entropy, which is fine
// for development, tests and demos but NOT for production: a real deployment
// needs a multi-party ceremony (or a transparent-setup proof system).

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import { CIRCUITS, type CircuitName } from "../packages/core/src/circuit.ts";
import { artifacts, BUILD_DIR } from "../packages/core/src/zk.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = path.join(ROOT, "circuits");
const PTAU_POWER = 13; // 2^13 = 8,192: the headcount circuit's constraints and public inputs just fit
const ptau = (name: string) => path.join(BUILD_DIR, `pot${PTAU_POWER}_${name}.ptau`);
// Full simplification halves the geofence circuit, and so the time a proof takes.
const OPTIONS = ["--O2", "--r1cs", "--wasm"];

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
export const compilerArgs = (name: CircuitName) => [`${name}.circom`, ...OPTIONS, "-o", "build", "-l", "build/library"];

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
      await writeFile(stampFile(name), await stamp(name));
    }
  } finally {
    await curve.terminate();
  }
}

// What a circuit was built from. When its source or the options change, its proving key
// no longer fits, and it is built again.
const stampFile = (name: CircuitName) => path.join(BUILD_DIR, `${name}.stamp`);

async function stamp(name: CircuitName): Promise<string> {
  const hash = createHash("sha256").update(OPTIONS.join(" "));
  // Without line endings, which git may change.
  for (const file of ["templates.circom", `${name}.circom`]) hash.update((await readFile(path.join(SOURCES, file), "utf8")).replaceAll("\r", ""));
  return hash.digest("hex");
}

async function isBuilt(name: CircuitName): Promise<boolean> {
  if (!Object.values(artifacts(name)).every(existsSync) || !existsSync(stampFile(name))) return false;
  return (await readFile(stampFile(name), "utf8")) === (await stamp(name));
}

export async function build(names: readonly CircuitName[] = CIRCUITS): Promise<void> {
  if (names.length === 0) return;
  for (const name of names) await compile(name);
  await setup(names);
}

export async function ensureArtifacts(): Promise<void> {
  const missing: CircuitName[] = [];
  for (const name of CIRCUITS) if (!(await isBuilt(name))) missing.push(name);
  await build(missing);
}

// `node scripts/build.ts` rebuilds the circuits (keeping the powers of tau).
// `node scripts/build.ts --if-missing` builds only what is missing or out of date. npm test
// runs it first, so test files running in parallel never race to compile a circuit.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await (process.argv.includes("--if-missing") ? ensureArtifacts() : build());
  console.log("circuits ready:", BUILD_DIR);
}
