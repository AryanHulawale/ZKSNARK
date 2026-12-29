// How many phones this computer can serve: npm run load -- [phones ...]
//
// Starts a server of its own on an empty database in a temporary folder, and lets that many
// phones do what they do all day: ask for questions every four seconds, and send a seal
// every minute. Prints how long the answers took. Both ends run on this computer, so a
// server with the computer to itself does better.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { Agent, request } from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { ROOT } from "../apps/api/src/config.ts";
import { makeBatch, signCommitment } from "../packages/core/src/commitment.ts";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { encodePoint } from "../packages/core/src/geo.ts";
import { inboxMessage } from "../packages/core/src/protocol.ts";
import { ensureArtifacts } from "./build.ts";

const [POLL, SEAL, SECONDS] = [4, 60, 10];
const sizes = process.argv.slice(2).map(Number);
if (sizes.some((n) => !Number.isInteger(n) || n < 1)) {
  console.error("Usage: npm run load -- [phones ...], for example: npm run load -- 500 2000");
  process.exit(2);
}
if (sizes.length === 0) sizes.push(500, 2000, 4000);

await ensureArtifacts();
const folder = mkdtempSync(path.join(os.tmpdir(), "qg-load-"));
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "production", QG_LOG: "info", QG_LIMITS: "off", PORT: "0", QG_DB: path.join(folder, "queryguard.db") };
const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "apps/api/src/main.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "inherit"] });
const port = await new Promise<string>((found) => createInterface({ input: server.stdout }).on("line", (line) => /listening at http:\S+:(\d+)/.test(line) && found(RegExp.$1)));

const agent = new Agent({ keepAlive: true, maxSockets: 200 });
// The milliseconds until the answer was there.
function send(method: string, at: string, body?: object, signed: Record<string, string> = {}): Promise<number> {
  const started = performance.now();
  return new Promise((done, fail) => {
    const sent = request({ agent, port, host: "127.0.0.1", method, path: at, headers: { ...signed, ...(body && { "content-type": "application/json" }) } }, (answer) => {
      answer.resume().on("end", () => (answer.statusCode! < 300 ? done(performance.now() - started) : fail(new Error(`${method} ${at}: ${answer.statusCode}`))));
    });
    sent.on("error", fail).end(body && JSON.stringify(body));
  });
}
async function inParts<T>(items: T[], size: number, work: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

const now = Math.floor(Date.now() / 1000);
const batch = await makeBatch([50, 40, 30, 20, 10].map((ago) => ({ ...encodePoint(18.922, 72.835), t: now - ago })));
const phones: DeviceKeys[] = [];
const rows: string[] = [];
try {
  for (const size of sizes) {
    const more = await Promise.all(Array.from({ length: size - phones.length }, () => createDeviceKeys()));
    await inParts(more, 100, (keys) => send("POST", "/api/devices", { publicKey: keys.publicKey }));
    phones.push(...more);
    const sealing = Math.min(more.length, Math.round((size * SECONDS) / SEAL));
    const seals = await Promise.all(more.slice(0, sealing).map((keys) => signCommitment(keys, batch)));

    // Signed ahead, so that only the server's work is on the clock.
    const time = Math.floor(Date.now() / 1000);
    const polls = await Promise.all(
      Array.from({ length: Math.round((size * SECONDS) / POLL) }, async (_, i) => {
        const { deviceId, sign } = phones[i % size];
        const headers = { "x-qg-time": `${time}`, "x-qg-signature": await sign(inboxMessage(deviceId, time)) };
        return () => send("GET", `/api/devices/${deviceId}/inbox`, undefined, headers);
      }),
    );
    const jobs = [
      ...polls.map((run, i) => ({ at: (i / polls.length) * SECONDS * 1000, run })),
      ...seals.map((seal, i) => ({ at: (i / seals.length) * SECONDS * 1000, run: () => send("POST", "/api/commitments", seal) })),
    ].sort((a, b) => a.at - b.at);
    const started = performance.now();
    const took: Promise<number>[] = [];
    for (const { at, run } of jobs) {
      const wait = started + at - performance.now();
      if (wait > 1) await new Promise((r) => setTimeout(r, wait));
      took.push(run());
    }
    const answered = await Promise.allSettled(took);
    const ms = answered.flatMap((a) => (a.status === "fulfilled" ? [a.value] : [])).sort((a, b) => a - b);
    const share = (part: number) => `${ms[Math.min(ms.length - 1, Math.floor(ms.length * part))].toFixed(0)} ms`;
    const lasted = (performance.now() - started) / 1000;
    rows.push(`| ${size.toLocaleString("en-US")} | ${Math.round(jobs.length / lasted)} | ${share(0.5)} | ${share(0.95)} | ${share(0.99)} | ${jobs.length - ms.length} |`);
    console.log(`${size} phones: done in ${lasted.toFixed(1)} s`);
  }
} finally {
  agent.destroy();
  server.kill();
  await new Promise((done) => server.once("exit", done));
  rmSync(folder, { recursive: true, force: true });
}
console.log(["", `${os.cpus()[0]?.model.trim()}, ${os.platform()}, Node ${process.version}`, "", "| Phones | Requests a second | Half answered within | 95% | 99% | Failed |", "|---|---|---|---|---|---|", ...rows].join("\n"));
