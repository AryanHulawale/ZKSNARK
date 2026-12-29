// Copies of the database.
//
// A copy is one file, made while the server works: SQLite writes it from a single moment, so
// it holds whole requests only. It goes under its own name only once all of it is on the
// disk, so a half-made one never passes for a copy. Before one is put back it is checked:
// the file, and the audit log's chain of hashes in it.
//
// A copy holds what the database holds: no phone's coordinates, and tokens only as hashes,
// but the key that signs the log. So a copy needs keeping as safely as the database.

import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { NO_HEAD, verifyAudit, type AuditHead } from "../../../packages/core/src/audit.ts";
import { isKnownVersion, SqliteStore, WAIT_MS } from "../../../packages/core/src/store.ts";
import type { Backups } from "./config.ts";
import { saveKeys } from "./keyCopies.ts";

// ---- making one ----

export function copyDatabase(from: string, to: string): void {
  if (!existsSync(from)) throw new Error(`There is no database at ${from}.`);
  if (existsSync(to)) throw new Error(`${to} is already there.`);
  mkdirSync(path.dirname(to), { recursive: true });
  const half = `${to}.part`;
  rmSync(half, { force: true });
  try {
    const db = new DatabaseSync(from, { readOnly: true, timeout: WAIT_MS });
    try {
      db.prepare("VACUUM INTO ?").run(half);
    } finally {
      db.close();
    }
    toDisk(half);
    renameSync(half, to);
  } finally {
    rmSync(half, { force: true });
  }
}

function toDisk(file: string): void {
  const handle = openSync(file, "r+");
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

// ---- the ones there are ----

const NAME = /^queryguard-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.db$/;
export const nameAt = (ms: number) => `queryguard-${new Date(ms).toISOString().slice(0, 19).replace(/:/g, "-")}Z.db`;

export type Backup = { file: string; at: number }; // when it was made, in ms

export function backupsIn(folder: string): Backup[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .flatMap((name) => {
      const m = NAME.exec(name);
      return m ? [{ file: path.join(folder, name), at: Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) }] : [];
    })
    .sort((a, b) => b.at - a.at);
}

// ---- making them by the clock ----

const LOOK_EVERY = 15 * 60_000; // rather than one long wait, so that a computer that slept catches up

type What = { file: string; keys?: string }; // the database, and the folder with the proving keys

export class BackupSchedule {
  readonly #options: Backups & What & { now: () => number; say: (line: string, failed?: boolean) => void };
  #timer: NodeJS.Timeout | undefined;
  #busy: Promise<boolean> | undefined;

  constructor(options: Backups & What & { now?: () => number; say: (line: string, failed?: boolean) => void }) {
    this.#options = { now: Date.now, ...options };
  }

  start(): void {
    this.#timer ??= setInterval(() => void this.ifDue(), LOOK_EVERY).unref();
    void this.ifDue();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    await this.#busy;
  }

  // How old the latest copy is, if there is one.
  ageSeconds(): number | undefined {
    const [latest] = backupsIn(this.#options.folder);
    return latest && Math.max(0, Math.round((this.#options.now() - latest.at) / 1000));
  }

  // Makes a copy if the latest is old enough, and says whether it did.
  ifDue(): Promise<boolean> {
    this.#busy ??= this.#ifDue().finally(() => (this.#busy = undefined));
    return this.#busy;
  }

  async #ifDue(): Promise<boolean> {
    const { file, keys, folder, everyHours, keep, now, say } = this.#options;
    try {
      const [latest] = backupsIn(folder);
      // A minute early is on time: the clock is looked at only now and then.
      if (latest && now() - latest.at < everyHours * 3_600_000 - 60_000) return false;
      const at = now();
      const to = path.join(folder, nameAt(at));
      await inTheBackground(file, to);
      if (keys) saveKeys(keys, folder, at);
      for (const old of backupsIn(folder).slice(keep)) rmSync(old.file, { force: true });
      say(`Backup made: ${to}`);
      return true;
    } catch (error) {
      say(`No backup was made. ${(error as Error).message}`, true);
      return false;
    }
  }
}

// In a thread of its own, so that requests don't wait for it.
function inTheBackground(from: string, to: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./backupWorker.ts", import.meta.url), { workerData: { from, to } });
    worker.once("message", (problem: string | null) => (problem === null ? resolve() : reject(new Error(problem))));
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("The copying stopped halfway.")));
  });
}

// ---- looking into one, and putting it back ----

const NOT_A_DATABASE = 26; // SQLite's number for it

export type Inspection = { problem?: string; phones: number; entries: number; lastEntryAt?: number };

export async function inspect(file: string): Promise<Inspection> {
  const wrong = (problem: string): Inspection => ({ problem: `${file} ${problem}`, phones: 0, entries: 0 });
  if (!existsSync(file)) return { problem: `There is no file at ${file}.`, phones: 0, entries: 0 };
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: WAIT_MS });
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (!isKnownVersion(version)) return wrong(version === 0 ? "isn't a QueryGuard database." : `is from another version of QueryGuard (${version}).`);
  } catch (error) {
    db?.close();
    const notOne = (error as { errcode?: number }).errcode === NOT_A_DATABASE;
    return wrong(notOne ? "isn't a QueryGuard database." : `is damaged: ${(error as Error).message}`);
  }
  try {
    const { integrity_check: found } = db.prepare("PRAGMA integrity_check(1)").get() as { integrity_check: string };
    if (found !== "ok") return wrong(`is damaged: ${found}`);
    const phones = (db.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n;
    const store = new SqliteStore(db, { asItIs: true });
    let head: AuditHead = NO_HEAD;
    let lastEntryAt: number | undefined;
    for (;;) {
      const entries = await store.audit(head.seq);
      if (entries.length === 0) break;
      const checked = await verifyAudit(entries, { from: head });
      if (!checked.ok) return wrong(`has an audit log that was changed: entry ${checked.brokenAt} doesn't fit.`);
      head = checked.head;
      lastEntryAt = entries.at(-1)!.time;
    }
    return { phones, entries: head.seq, lastEntryAt };
  } catch (error) {
    return wrong(`is damaged: ${(error as Error).message}`);
  } finally {
    db.close();
  }
}

// Puts a copy in the database's place. The database that is there now is kept beside it.
export async function restore(from: string, to: string): Promise<{ setAside: string | undefined }> {
  const { problem } = await inspect(from);
  if (problem) throw new Error(problem);
  mkdirSync(path.dirname(to), { recursive: true });
  let setAside: string | undefined;
  const half = `${to}.part`;
  copyFileSync(from, half);
  try {
    toDisk(half);
    if (existsSync(to)) {
      freeUp(to);
      const { dir, name, ext } = path.parse(to);
      setAside = path.join(dir, `${name} (before ${nameAt(Date.now()).slice(11, -3)})${ext}`);
      renameSync(to, setAside);
    }
    renameSync(half, to);
  } finally {
    rmSync(half, { force: true });
  }
  return { setAside };
}

// Fails if another program has the database open. Everything goes into the one file, so that
// moving that moves all of it. A database too damaged for this is moved as it is.
function freeUp(file: string): void {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { timeout: 0 });
    db.prepare("PRAGMA journal_mode = DELETE").get();
  } catch (error) {
    if (/locked|busy/i.test((error as Error).message)) throw new Error(`${file} is in use. Stop the server first, then try again.`);
  } finally {
    db?.close();
  }
}
