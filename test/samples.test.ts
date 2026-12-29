// The programs shown on the Developers screen: each is run here as it stands there, in a
// folder with nothing but the client, against a real server.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { askSample, COMMANDS, commandSamples, hookPython, hookSample, messages, readPython, readSample } from "../apps/web/src/developers/samples.ts";
import { clientWithKeys } from "../apps/api/src/clientKeys.ts";
import { newHookId, newHookSecret, signHook } from "../packages/core/src/hooks.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { CLIENT, clientText } from "../scripts/client.ts";
import { T0 } from "./helpers.ts";
import { date, running } from "./program.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-samples-"));
before(async () => {
  await ensureArtifacts();
  writeFileSync(path.join(folder, CLIENT), clientWithKeys(await clientText()));
});
after(() => rmSync(folder, { recursive: true, force: true }));
after(shutdown);

const { PATH = "", SystemRoot = "" } = process.env;
const python = ["python", "python3"].find((name) => /^Python 3\.(9|\d\d)/.test(spawnSync(name, ["--version"], { encoding: "utf8" }).stdout ?? ""));

function start(command: string, args: string[], env: Record<string, string>): { child: ChildProcess; ended: Promise<{ status: number | null; out: string; err: string }>; said: (what: string) => Promise<void>; running: () => boolean } {
  const child = spawn(command, args, { cwd: folder, env: { PATH, SystemRoot, ...env }, timeout: 20_000 });
  let [out, err] = ["", ""];
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (err += data));
  const ended = new Promise<{ status: number | null; out: string; err: string }>((done) => child.on("close", (status) => done({ status, out, err })));
  const running = () => child.exitCode === null && child.signalCode === null;
  const said = async (what: string) => {
    while (!out.includes(what)) {
      assert.ok(running(), err);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { child, ended, said, running };
}

// The same text with one thing in it exchanged that a test can't leave to chance.
function changed(text: string, from: string, to: string): string {
  assert.equal(text.split(from).length, 2, `"${from}" is there once`);
  return text.replace(from, to);
}

test("asking every phone, and reading the answers afterwards", async () => {
  const w = await running();
  const [near, far] = [await w.phoneAt(30), await w.phoneAt(3000)];
  w.at(T0 + 400);
  writeFileSync(path.join(folder, "ask.mjs"), changed(askSample(w.url), "new Date()", `new Date("${date(T0 + 300).toISOString()}")`));
  writeFileSync(path.join(folder, "queryguard.key"), `${w.key}\n`);
  writeFileSync(path.join(folder, "queryguard.env"), `QG_TOKEN=${w.token}\n`);
  const [node, ...args] = commandSamples(w.url).run.split(" ");
  assert.equal(node, "node");
  const asking = start(process.execPath, args, {});
  while (!(await w.answer(near))) await new Promise((r) => setTimeout(r, 20));
  while (!(await w.answer(far, "decline"))) await new Promise((r) => setTimeout(r, 20));
  const { status, out, err } = await asking.ended;
  assert.deepEqual([status, err], [0, ""]);
  assert.deepEqual(out.trim().split("\n").sort(), [`${near.deviceId} proved high`, `${far.deviceId} no-proof`].sort());

  // Only the token, and answers are checked all the same.
  writeFileSync(path.join(folder, "read.mjs"), readSample(w.url));
  const reading = await start(process.execPath, ["read.mjs"], { QG_TOKEN: w.token }).ended;
  assert.deepEqual([reading.status, reading.err], [0, ""]);
  assert.equal(reading.out.trim().split("\n").length, 2);
  assert.match(reading.out, new RegExp(`Site A ${near.deviceId} proved`));

  if (!python) return;
  writeFileSync(path.join(folder, "read.py"), readPython(w.url));
  const other = await start(python, ["read.py"], { QG_TOKEN: w.token }).ended;
  assert.deepEqual([other.status, other.err], [0, ""]);
  assert.match(other.out, new RegExp(`${near.deviceId} proved`));
});

test("a webhook's messages: taken from this server, and from nobody else", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const asked = await w.guard.ask({ phone: phone.deviceId, zone: "site-a", from: date(T0 + 60), to: date(T0 + 240) });
  await w.answer(phone);
  const secret = newHookSecret();
  const port = await new Promise<number>((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
  writeFileSync(path.join(folder, "hook.mjs"), changed(hookSample(w.url), "8080", `${port}`));
  const { child, said, running: listens } = start(process.execPath, ["hook.mjs"], { QG_TOKEN: w.token, QG_HOOK_SECRET: secret });

  const shown = messages["question.ended"];
  const body = JSON.stringify({ ...shown, data: { ...shown.data, queryId: asked.id } });
  const headers = await signHook(secret, newHookId(), Math.floor(Date.now() / 1000), body);
  const send = async (more: object) => (await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body, headers: { ...headers, ...more } })).status;
  for (let status = 0; status !== 204; ) {
    assert.ok(listens(), `the program ended, after an answer of ${status}`);
    status = await send({}).catch(() => 0); // until it listens
    await new Promise((r) => setTimeout(r, 30));
  }
  await said(`${phone.deviceId} proved`);
  assert.equal(await send({ "webhook-id": newHookId() }), 401);
  child.kill();

  if (!python) return;
  writeFileSync(path.join(folder, "check.py"), hookPython());
  writeFileSync(path.join(folder, "try.py"), `import sys, json\nfrom check import is_genuine\nfor headers in json.loads(sys.argv[2]):\n    print(is_genuine(sys.argv[1], headers, sys.argv[3].encode()))\n`);
  const old = await signHook(secret, headers["webhook-id"], Math.floor(Date.now() / 1000) - 3600, body);
  const cases = [headers, { ...headers, "webhook-id": "msg_other" }, old];
  const { out, err } = await start(python, ["try.py", secret, JSON.stringify(cases), body], {}).ended;
  assert.equal(err, "");
  assert.deepEqual(out.trim().split(/\s+/), ["True", "False", "False"]);
});

test("every command that is shown is one the client understands", async () => {
  const w = await running();
  const { admin } = await w.guard.rules();
  const { settings, steps, windows, cron } = commandSamples(w.url, { admin });
  writeFileSync(path.join(folder, "queryguard.env"), changed(settings, "qgv_…", w.token));
  writeFileSync(path.join(folder, "queryguard.key"), w.key);
  assert.ok(steps.length >= 3);
  assert.ok(settings.includes(admin) && !commandSamples(w.url).settings.includes("QG_ADMIN"));
  for (const line of [...steps, ...[windows, cron].map((text) => /node --env-file.*?\.csv/.exec(text)![0])]) {
    const [node, ...args] = line.split(" ");
    assert.equal(node, "node");
    const { status, err } = await start(process.execPath, args, {}).ended;
    // Nobody lets this program ask yet, so asking ends with that. What it must not do is not understand.
    assert.ok(status !== 2 && !/Error|not understand/.test(err), `${line}: ${status} ${err}`);
  }
  assert.ok(/\/TR "([^"]*)"/.exec(windows)![1].length <= 261, "as long as Windows allows");

  const { out } = await start(process.execPath, [CLIENT, "help"], {}).ended;
  const real = [...out.split("\n\n")[1].matchAll(/^  ([a-z]+)/gm)].map(([, name]) => name);
  assert.deepEqual(COMMANDS.map(([name]) => name), real, "the list of commands has all of them");
});
