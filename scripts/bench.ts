// Measure both circuits on this computer: size, proving time, checking time.
// Usage: npm run bench -- [runs]   (default 5 runs)
// Writes docs/benchmarks.md and prints the same table. A phone measures itself: see "How
// fast is this phone?" on its Records tab.

import { statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import type { CircuitName } from "../packages/core/src/circuit.ts";
import { measureSpeed } from "../packages/core/src/speed.ts";
import { artifacts, prove, shutdown, verify } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "./build.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runs = Number(process.argv[2] ?? 5);

await ensureArtifacts();

const bytes: Partial<Record<CircuitName, number>> = {};
const speed = await measureSpeed(
  {
    prove,
    verify: (name, signals, proof) => {
      bytes[name] = Buffer.byteLength(JSON.stringify(proof));
      return verify(signals, proof, name);
    },
    now: () => performance.now(),
  },
  runs,
);

const kb = (file: string) => `${Math.round(statSync(file).size / 1024).toLocaleString("en-US")} KB`;
const ms = (x: number) => `${x.toFixed(0)} ms`;

const measured: string[][] = [];
for (const { name, proveMs, verifyMs } of speed.circuits) {
  const { r1cs, wasm, zkey } = artifacts(name);
  const info = await snarkjs.r1cs.info(r1cs);
  measured.push([
    info.nConstraints.toLocaleString("en-US"),
    `${info.nPubInputs} / ${info.nPrvInputs}`,
    ms(proveMs),
    ms(verifyMs),
    `256 bytes raw (2 G1 + 1 G2 points); ${bytes[name]} as JSON`,
    kb(zkey),
    kb(wasm),
  ]);
}

const labels = ["Constraints", "Public / private inputs", `Prove (median of ${runs})`, `Verify (median of ${runs})`, "Proof size", "Proving key (zkey)", "Circuit WASM"];
const table = ["| Measure | Where a phone was (geofence) | Counted once (headcount) |", "|---|---|---|", ...labels.map((label, i) => `| ${label} | ${measured[0][i]} | ${measured[1][i]} |`)].join("\n");
const machine = `${os.cpus()[0]?.model.trim()} (${os.cpus().length} threads), ${os.platform()} ${os.release()}, Node ${process.version}`;
const md = `# Circuit benchmarks

Measured with \`npm run bench -- ${runs}\` on ${new Date().toISOString().slice(0, 10)}.

Machine: ${machine}

Proof system: Groth16 on BN254 (snarkjs 0.8).

${table}

Sealing a full batch of ${speed.readings.toLocaleString("en-US")} readings (Poseidon leaves and Merkle tree) takes ${ms(speed.sealMs)}.

These times are for Node.js on a laptop. A phone in a browser is typically several times
slower. To measure one, open the phone screen on it and choose "How fast is this phone?" on
the Records tab.

The proving keys come from a single-contributor development setup. They are fine for
tests and demos, not for production (see README).
`;

await mkdir(path.join(ROOT, "docs"), { recursive: true });
await writeFile(path.join(ROOT, "docs", "benchmarks.md"), md);
console.log(md);
await shutdown();
