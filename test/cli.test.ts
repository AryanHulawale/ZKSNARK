import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createDeviceKeys, fingerprint } from "../packages/core/src/device.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Runs the project's commands against a database file of their own.
async function withDatabase(use: (run: (script: string, ...args: string[]) => string, file: string) => Promise<void>) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-cli-"));
  const file = path.join(folder, "queryguard.db");
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", `scripts/${script}.ts`, ...args], {
      cwd: ROOT,
      env: { ...process.env, QG_DB: file },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    await use(run, file);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test("the verifier command creates an account, prints its token once, and lists accounts", async () => {
  await withDatabase(async (run, file) => {
    const tokenIn = (output: string) => /qgv_[A-Za-z0-9_-]{43}/.exec(output)?.[0] ?? assert.fail(output);
    const token = tokenIn(run("verifier", "add", "site-a-security", "Site A security desk", "Site A"));
    assert.match(run("verifier", "list"), /site-a-security\s+Site A security desk \(Site A\)/);
    assert.doesNotMatch(run("verifier", "list"), /qgv_/);
    assert.throws(() => run("verifier", "add", "site-a-security", "Impostor"), /already exists/);
    const renewed = tokenIn(run("verifier", "token", "site-a-security"));

    const store = new SqliteStore(file);
    const server = new Server({ now: () => 0, store });
    assert.equal(await server.verifierForToken(token), undefined);
    assert.equal((await server.verifierForToken(renewed))?.verifierId, "site-a-security");
    store.close();
  });
});

test("a database from an earlier version is kept, and the command says where", async () => {
  await withDatabase(async (run, file) => {
    const old = new DatabaseSync(file);
    old.exec("PRAGMA user_version = 3");
    old.close();
    assert.match(run("verifier", "list"), /kept in .*queryguard \(version 3\)\.db[\s\S]*No verifiers yet/);
    assert.deepEqual(readdirSync(path.dirname(file)).sort(), ["queryguard (version 3).db", "queryguard.db"]);
    assert.doesNotMatch(run("verifier", "list"), /kept in/);
  });
});

test("the admin command prints a setup code that makes one browser's key the authorizer", async () => {
  await withDatabase(async (run, file) => {
    const output = run("admin", "setup");
    const code = /qga_[A-Za-z0-9_-]{24}/.exec(output)?.[0] ?? assert.fail(output);
    assert.doesNotMatch(output, /already has an admin/);
    const store = new SqliteStore(file);
    const server = new Server({ now: () => Math.floor(Date.now() / 1000), store });
    const { publicKey } = await createDeviceKeys();
    assert.deepEqual(await server.claim(code, publicKey), { ok: true });
    store.close();
    assert.ok(run("admin", "setup").includes(await fingerprint(publicKey)), "a second code names the admin it would replace");
    assert.throws(() => run("admin", "publish"), /usage/);
  });
});
