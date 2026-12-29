// The one file that programs get (scripts/client.ts): that it works alone, in a folder with
// nothing else in it.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { CIRCUITS } from "../packages/core/src/circuit.ts";
import { artifacts, shutdown } from "../packages/core/src/zk.ts";
import { buildApp } from "../apps/api/src/app.ts";
import { clientWithKeys } from "../apps/api/src/clientKeys.ts";
import config from "../apps/web/vite.config.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { CLIENT, clientFile, clientText } from "../scripts/client.ts";
import { T0 } from "./helpers.ts";
import { date, running } from "./program.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-client-"));
let text = "";

before(async () => {
  await ensureArtifacts();
  text = clientWithKeys(await clientText());
  writeFileSync(path.join(folder, CLIENT), text);
});
after(() => rmSync(folder, { recursive: true, force: true }));
after(shutdown);

// Runs node in that folder, with nothing of this project's in its surroundings.
function node(args: string[], env: Record<string, string> = {}): Promise<{ status: number | null; out: string; err: string }> {
  return new Promise((done, fail) => {
    const { PATH = "", SystemRoot = "" } = process.env;
    const child = spawn(process.execPath, args, { cwd: folder, env: { PATH, SystemRoot, ...env }, timeout: 20_000 });
    let [out, err] = ["", ""];
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (err += data));
    child.on("error", fail);
    child.on("close", (status) => done({ status, out, err }));
  });
}

test("it needs nothing but Node", async () => {
  const from = [...text.matchAll(/^(?:import|export) [^"\n]*from "([^"]+)"/gm)].map(([, name]) => name.replace(/^node:/, ""));
  assert.ok(from.length > 0);
  assert.deepEqual(from.filter((name) => !builtinModules.includes(name)), []);
  assert.ok(!/ZZZZZZ|[A-Z]:\\\\|\/home\/|\/Users\//.test(text), "and doesn't tell where it was made");
  assert.deepEqual(readdirSync(folder), [CLIENT]);
});

test("it is part of the website, which a server hands out with it", async () => {
  const { plugins } = await (config as unknown as (about: object) => Promise<{ plugins: { name?: string }[] }>)({ command: "build", mode: "production" });
  assert.ok(plugins.flat().some((plugin) => plugin?.name === "client-file"));

  const webRoot = mkdtempSync(path.join(os.tmpdir(), "queryguard-web-"));
  after(() => rmSync(webRoot, { recursive: true, force: true }));
  writeFileSync(path.join(webRoot, "index.html"), "<title>the app</title>");
  const emitFile = ({ fileName, source }: { fileName: string; source: string }) => writeFileSync(path.join(webRoot, fileName), source);
  await (clientFile().generateBundle as (this: object) => Promise<void>).call({ emitFile });
  assert.deepEqual(readdirSync(webRoot).sort(), ["index.html", "queryguard-client.d.mts", CLIENT].sort());

  const app = buildApp({ server: new Server({ now: () => T0, store: new SqliteStore(new DatabaseSync(":memory:")) }), webRoot });
  const script = await app.inject(`/${CLIENT}`);
  assert.equal(script.statusCode, 200);
  assert.match(String(script.headers["content-type"]), /^(text|application)\/javascript/);
  assert.equal(script.body, text);
  assert.equal((await app.inject({ method: "HEAD", url: `/${CLIENT}` })).statusCode, 200);
  const types = await app.inject("/queryguard-client.d.mts");
  assert.equal(types.statusCode, 200);
  assert.match(types.body, /export class QueryGuard /);
  await app.close();
});

// A server's keys are its own, and may be put back from a copy long after the website was built.
test("the keys in it are the ones that its server has now", async () => {
  const circuitDir = mkdtempSync(path.join(os.tmpdir(), "queryguard-keys-"));
  const webRoot = mkdtempSync(path.join(os.tmpdir(), "queryguard-web-"));
  after(() => [circuitDir, webRoot].forEach((made) => rmSync(made, { recursive: true, force: true })));
  for (const name of CIRCUITS) copyFileSync(artifacts(name).vkey, path.join(circuitDir, `${name}_vkey.json`));
  writeFileSync(path.join(webRoot, "index.html"), "<title>the app</title>");
  writeFileSync(path.join(webRoot, CLIENT), await clientText());
  const app = buildApp({ server: new Server({ now: () => T0, store: new SqliteStore(new DatabaseSync(":memory:")) }), webRoot, circuitDir });
  assert.equal((await app.inject(`/${CLIENT}`)).body, text);
  writeFileSync(path.join(circuitDir, "geofence_vkey.json"), JSON.stringify({ another: "key" }));
  const other = (await app.inject(`/${CLIENT}`)).body;
  assert.notEqual(other, text);
  assert.ok(other.includes('"geofence":{"another":"key"}'));
  await app.close();
});

test("a program can import it, ask, get a checked answer and end", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  writeFileSync(
    path.join(folder, "program.mjs"),
    `import { QueryGuard } from "./${CLIENT}";
     const guard = new QueryGuard({ server: process.env.SERVER, token: process.env.TOKEN, key: process.env.KEY, every: 0.05 });
     const asked = await guard.ask({ phone: process.env.PHONE, zone: "site-a", from: "${date(T0 + 60).toISOString()}", to: "${date(T0 + 240).toISOString()}" });
     const answer = await guard.wait(asked.id);
     console.log(JSON.stringify([answer.id, answer.state, answer.rating.level]));`,
  );
  const program = node(["program.mjs"], { SERVER: w.url, TOKEN: w.token, KEY: w.key, PHONE: phone.deviceId });
  while (!(await w.answer(phone))) await new Promise((r) => setTimeout(r, 20));
  const { status, out, err } = await program;
  assert.equal(err, "");
  assert.equal(status, 0);
  const [id, ...rest] = JSON.parse(out) as string[];
  assert.deepEqual(rest, ["proved", "high"]);

  // As a command it saves the receipt, and checks it with nothing but itself.
  const saved = await node([CLIENT, "receipt", id, "--out", "receipt.json"], { QG_SERVER: w.url, QG_TOKEN: w.token });
  assert.deepEqual([saved.status, saved.err], [0, ""]);
  const good = await node([CLIENT, "check", "receipt.json"]);
  assert.deepEqual([good.status, good.err], [0, ""]);
  assert.match(good.out, /^It holds\./);
  const changed = readFileSync(path.join(folder, "receipt.json"), "utf8").replace('"score": 100', '"score": 99');
  writeFileSync(path.join(folder, "changed.json"), changed);
  assert.equal((await node([CLIENT, "check", "changed.json"])).status, 1);
});
