// The server as it is started for real, as a program of its own.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { backupsIn, inspect } from "../apps/api/src/backup.ts";
import { ROOT } from "../apps/api/src/config.ts";
import { keysFor } from "../apps/api/src/keyCopies.ts";
import { ensureArtifacts } from "../scripts/build.ts";

const folder = mkdtempSync(path.join(tmpdir(), "qg-start-"));
const children: ChildProcess[] = [];

function start(env: Record<string, string>) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "apps/api/src/main.ts"], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, PORT: "0", QG_DB: path.join(folder, "queryguard.db"), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  return child;
}

before(() => ensureArtifacts());
after(async () => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill() && (await once(child, "exit"));
  rmSync(folder, { recursive: true, force: true });
});

test("with wrong settings it doesn't start, and says which", async () => {
  const child = start({ PORT: "eighty", QG_BACKUPS_KEPT: "none" });
  let said = "";
  child.stderr!.on("data", (chunk) => (said += chunk));
  const [code] = await once(child, "close");
  assert.equal(code, 1);
  assert.match(said, /- PORT must be/);
  assert.match(said, /- QG_BACKUPS_KEPT must be/);
  assert.equal(/\n\s+at /.test(said), false, "no stack trace");
});

test("in production it says in its log where it listens, is ready, counts, and makes a backup at once", async () => {
  const token = "t".repeat(40);
  const backups = path.join(folder, "backups");
  const child = start({ NODE_ENV: "production", QG_METRICS_TOKEN: token, QG_BACKUPS: backups });
  const lines: { msg: string; level: number }[] = [];
  let at = "";
  for await (const line of createInterface({ input: child.stdout! })) {
    const entry = JSON.parse(line) as { msg: string; level: number }; // every line is one, for whatever collects them
    lines.push(entry);
    at ||= /Server listening at (\S+)/.exec(entry.msg)?.[1] ?? "";
    if (entry.msg.startsWith("Backup made")) break;
  }
  assert.match(at, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await fetch(`${at}/api/ready`)).status, 200);
  assert.deepEqual(await (await fetch(`${at}/api/admin/setup`)).json(), { needsCode: true }, "even from this computer");
  const figures = await (await fetch(`${at}/api/metrics`, { headers: { authorization: `Bearer ${token}` } })).text();
  assert.match(figures, /^queryguard_backup_age_seconds \d+$/m);
  const [{ file }] = backupsIn(backups);
  assert.equal((await inspect(file)).problem, undefined);
  assert.ok(keysFor(file), "with the keys its answers are checked with");
});
