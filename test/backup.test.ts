// Copies of the database, made while the server works, and putting one back.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { backupsIn, BackupSchedule, copyDatabase, inspect, nameAt, restore } from "../apps/api/src/backup.ts";
import { keysFor, putKeysBack, saveKeys } from "../apps/api/src/keyCopies.ts";
import { CIRCUITS } from "../packages/core/src/circuit.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { Server } from "../packages/core/src/server.ts";
import { openStore, type SqliteStore } from "../packages/core/src/store.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { openOffice, T0 } from "./helpers.ts";

const run = promisify(execFile);
const HOUR = 3_600_000;
const folders: string[] = [];
const stores: SqliteStore[] = [];
const folder = () => {
  const made = mkdtempSync(path.join(tmpdir(), "qg-backup-"));
  folders.push(made);
  return made;
};
after(async () => {
  for (const s of stores) try { s.close(); } catch { /* closed by the test */ }
  for (const f of folders) rmSync(f, { recursive: true, force: true });
  await shutdown();
});

async function working(phones = 3) {
  const file = path.join(folder(), "queryguard.db");
  const { store } = openStore(file);
  stores.push(store);
  const server = new Server({ now: () => T0, store });
  await (await openOffice(server)).hire("site-a-security");
  const join = async () => server.registerDevice((await createDeviceKeys()).publicKey);
  for (let i = 0; i < phones; i++) await join();
  return { file, store, server, join };
}

test("the server and a command can use the database at once: one waits for the other", async () => {
  const { file, join } = await working();
  const db = new DatabaseSync(file);
  assert.equal((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
  // Another program holds the database for half a second. A write in the meantime waits.
  const other = run(process.execPath, ["--disable-warning=ExperimentalWarning", "-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec("BEGIN IMMEDIATE");
    console.log("held");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    db.exec("COMMIT");
  `]);
  await new Promise((resolve) => other.child.stdout!.once("data", resolve));
  const started = performance.now();
  assert.ok(await join());
  assert.ok(performance.now() - started > 100, "it waited");
  await other;
  db.close();
});

test("a copy made while the server works is whole, and opens as a database of its own", async () => {
  const { file, join, server } = await working();
  const to = path.join(folder(), "copy.db");
  copyDatabase(file, to);
  await join(); // after the copy
  const found = await inspect(to);
  assert.deepEqual([found.problem, found.phones, found.entries], [undefined, 3, await server.figures().then((f) => f.log_entries)]);
  assert.deepEqual(readdirSync(path.dirname(to)), ["copy.db"], "one file is all of it");
  assert.throws(() => copyDatabase(file, to), /already/, "it never writes over a copy");
  assert.throws(() => copyDatabase(path.join(folder(), "none.db"), path.join(folder(), "x.db")), /no database/);
});

test("a damaged copy, or one whose log was changed, says so", async () => {
  const { file } = await working();
  const to = path.join(folder(), "copy.db");
  copyDatabase(file, to);
  const [cut, changed, other] = ["cut.db", "changed.db", "notes.txt"].map((name) => path.join(path.dirname(to), name));
  copyFileSync(to, cut);
  truncateSync(cut, 20_000);
  assert.match((await inspect(cut)).problem ?? "", /damaged/);
  copyFileSync(to, changed);
  const db = new DatabaseSync(changed);
  db.exec("UPDATE audit SET time = time + 1 WHERE seq = 2");
  db.close();
  assert.match((await inspect(changed)).problem ?? "", /log/);
  writeFileSync(other, "not a database");
  assert.match((await inspect(other)).problem ?? "", /isn't a QueryGuard database/);
  assert.match((await inspect(path.join(path.dirname(to), "missing.db"))).problem ?? "", /no file/);
});

test("the server makes a copy when the last one is old enough, and keeps only as many as it should", async () => {
  const { file } = await working();
  const to = folder();
  let now = Date.UTC(2026, 11, 28, 8, 0, 0);
  const said: string[] = [];
  const schedule = new BackupSchedule({ file, folder: to, everyHours: 24, keep: 3, now: () => now, say: (line) => said.push(line) });
  writeFileSync(path.join(to, "something of yours.db"), "");
  assert.equal(await schedule.ifDue(), true, "there was none");
  assert.deepEqual(backupsIn(to).map((b) => path.basename(b.file)), ["queryguard-2026-12-28T08-00-00Z.db"]);
  now += 23 * HOUR;
  assert.equal(await schedule.ifDue(), false);
  for (let day = 0; day < 4; day++) {
    now += 24 * HOUR;
    assert.equal(await schedule.ifDue(), true);
  }
  assert.equal(backupsIn(to).length, 3);
  assert.equal(backupsIn(to)[0].at, now, "the newest first");
  assert.ok(existsSync(path.join(to, "something of yours.db")), "what it didn't make it leaves alone");
  assert.equal(schedule.ageSeconds(), 0);
  assert.equal(said.length, 5);
});

test("a copy that couldn't be made is reported, tried again, and doesn't pass for one", async () => {
  const said: string[] = [];
  const to = folder();
  const schedule = new BackupSchedule({ file: path.join(folder(), "gone.db"), folder: to, everyHours: 24, keep: 3, say: (line) => said.push(line) });
  assert.equal(await schedule.ifDue(), false);
  assert.match(said[0], /no backup was made/i);
  assert.deepEqual(readdirSync(to), []);
  assert.equal(schedule.ageSeconds(), undefined);
});

test("putting a copy back keeps the present database too, under another name", async () => {
  const { file, store, join } = await working(2);
  const copy = path.join(folder(), "copy.db");
  copyDatabase(file, copy);
  await join();
  await assert.rejects(restore(copy, file), /in use/, "not while the server has it open");
  store.close();
  const { setAside } = await restore(copy, file);
  assert.deepEqual([(await inspect(file)).phones, (await inspect(setAside!)).phones], [2, 3]);
  const { store: again } = openStore(file);
  stores.push(again);
  assert.equal((await again.figures(T0)).phones, 2);
});

test("a copy with something wrong isn't put back, and nothing changes", async () => {
  const { file, store } = await working();
  store.close();
  const bad = path.join(folder(), "bad.db");
  writeFileSync(bad, "x".repeat(5000));
  await assert.rejects(restore(bad, file), /isn't a QueryGuard database/);
  assert.deepEqual(readdirSync(path.dirname(file)), ["queryguard.db"]);
  assert.equal((await inspect(file)).phones, 3);
});

test("a copy can be put back where there is no database yet: that is how to move to another computer", async () => {
  const { file } = await working();
  const copy = path.join(folder(), "copy.db");
  copyDatabase(file, copy);
  const elsewhere = path.join(folder(), "data", "queryguard.db");
  assert.deepEqual(await restore(copy, elsewhere), { setAside: undefined });
  assert.equal((await inspect(elsewhere)).phones, 3);
});

test("an old copy's age is read from its name, not from when the file was last touched", async () => {
  const to = folder();
  const file = path.join(to, "queryguard-2026-12-01T00-00-00Z.db");
  writeFileSync(file, "");
  utimesSync(file, new Date(), new Date());
  assert.equal(backupsIn(to)[0].at, Date.UTC(2026, 11, 1));
});

// ---------------- the proving keys ----------------

// Stands for circuits/build, with keys that `mark` tells apart.
function keysMarked(mark: string, dir = folder()) {
  for (const name of CIRCUITS) {
    mkdirSync(path.join(dir, `${name}_js`), { recursive: true });
    for (const file of [`${name}_js/${name}.wasm`, `${name}.zkey`, `${name}_vkey.json`, `${name}.stamp`]) writeFileSync(path.join(dir, file), `${mark} ${file}`);
  }
  writeFileSync(path.join(dir, "pot13_final.ptau"), "big, and the same for everybody");
  return dir;
}
const markIn = (dir: string) => readFileSync(path.join(dir, "geofence.zkey"), "utf8").split(" ")[0];

test("the keys that answers are checked with are saved beside the copies, once for as long as they stay the same", () => {
  const [to, dir] = [folder(), keysMarked("first")];
  const at = Date.UTC(2026, 11, 1);
  const saved = saveKeys(dir, to, at)!;
  assert.equal(path.basename(saved), "keys-2026-12-01T00-00-00Z");
  assert.deepEqual(readdirSync(saved).sort(), CIRCUITS.flatMap((name) => [`${name}.stamp`, `${name}.zkey`, `${name}_js`, `${name}_vkey.json`]).sort());
  assert.equal(saveKeys(dir, to, at + 24 * HOUR), undefined);
  keysMarked("second", dir);
  assert.ok(saveKeys(dir, to, at + 48 * HOUR));
  assert.equal(readdirSync(to).length, 2);

  // Each copy goes with the keys of its time.
  const copyAt = (hours: number) => path.join(to, nameAt(at + hours * HOUR));
  assert.deepEqual([0, 47, 48, 900].map((hours) => markIn(keysFor(copyAt(hours))!)), ["first", "first", "second", "second"]);
  assert.equal(markIn(keysFor(copyAt(-5))!), "first", "one from before there were any copies of keys");
  assert.equal(markIn(keysFor(path.join(to, "renamed.db"))!), "second");
  assert.equal(keysFor(path.join(folder(), "copy.db")), undefined);
  // A set that has lost a file is no set.
  rmSync(path.join(to, "keys-2026-12-03T00-00-00Z", "headcount.zkey"));
  assert.equal(markIn(keysFor(copyAt(900))!), "first");
});

test("keys that were made only in part aren't saved, nor is a folder without any", () => {
  const [to, dir] = [folder(), keysMarked("first")];
  rmSync(path.join(dir, "headcount.zkey"));
  assert.equal(saveKeys(dir, to, 0), undefined);
  assert.equal(saveKeys(folder(), to, 0), undefined);
  assert.deepEqual(readdirSync(to), []);
});

test("putting keys back keeps the ones that were there, and does nothing if they are the same", () => {
  const [to, dir] = [folder(), keysMarked("ours")];
  const saved = saveKeys(dir, to, 0)!;
  assert.deepEqual(putKeysBack(saved, dir), { changed: false });
  const elsewhere = keysMarked("made here");
  const { changed, setAside } = putKeysBack(saved, elsewhere);
  assert.equal(changed, true);
  assert.deepEqual([markIn(elsewhere), markIn(setAside!)], ["ours", "made"]);
  assert.deepEqual(putKeysBack(saved, folder()), { changed: true, setAside: undefined }, "where there were none");
});

test("the server's own schedule saves the keys too", async () => {
  const { file } = await working();
  const [to, dir] = [folder(), keysMarked("ours")];
  const said: string[] = [];
  const schedule = new BackupSchedule({ file, keys: dir, folder: to, everyHours: 24, keep: 3, say: (line) => said.push(line) });
  assert.equal(await schedule.ifDue(), true);
  assert.equal(said.length, 1);
  const [{ file: copy }] = backupsIn(to);
  assert.equal(markIn(keysFor(copy)!), "ours");
});
