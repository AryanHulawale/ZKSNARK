// Copies of the server's database.
//
//   npm run backup                      make one now, while the server works
//   npm run backup -- list              list the ones there are
//   npm run backup -- check <copy>      check one, all of it, without using it
//   npm run restore -- <copy>           put one back; stop the server first
//
// They go to the folder named by QG_BACKUPS, or data/backups, with the keys that answers are
// checked with (keyCopies.ts). With QG_BACKUPS set the server makes one every day by itself
// (docs/operations.md).

import path from "node:path";
import { backupsIn, copyDatabase, inspect, nameAt, restore } from "../apps/api/src/backup.ts";
import { backupFolder, settingsOrExit } from "../apps/api/src/config.ts";
import { keysFor, putKeysBack, saveKeys } from "../apps/api/src/keyCopies.ts";
import { BUILD_DIR } from "../packages/core/src/zk.ts";

const USAGE = `usage:
  npm run backup
  npm run backup -- list
  npm run backup -- check <copy>
  npm run restore -- <copy>`;

const settings = settingsOrExit();
const { database } = settings;
const folder = backupFolder(settings);
const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const contents = ({ phones, entries, lastEntryAt }: { phones: number; entries: number; lastEntryAt?: number }) =>
  `${phones} phones and ${entries} log entries${lastEntryAt ? `, the last from ${when(lastEntryAt * 1000)}` : ""}`;

const [command = "make", ...args] = process.argv.slice(2);
try {
  if (command === "make" && args.length === 0) {
    const now = Date.now();
    const file = path.join(folder, nameAt(now));
    copyDatabase(database, file);
    console.log(`Backup made: ${file}`);
    const keys = saveKeys(BUILD_DIR, folder, now);
    if (keys) console.log(`With the keys that its answers are checked with: ${keys}`);
  } else if (command === "list" && args.length === 0) {
    const all = backupsIn(folder);
    if (all.length === 0) console.log(`There are no backups in ${folder}.`);
    for (const { file, at } of all) console.log(`${when(at)}  ${file}`);
  } else if (command === "check" && args.length === 1) {
    const found = await inspect(args[0]);
    if (found.problem) throw new Error(found.problem);
    console.log(`It is whole: ${contents(found)}.`);
  } else if (command === "restore" && args.length === 1) {
    const found = await inspect(args[0]);
    const { setAside } = await restore(args[0], database);
    console.log(`The database is now the copy: ${contents(found)}.`);
    if (setAside) console.log(`The one before is kept in ${setAside}`);
    const keys = keysFor(args[0]);
    const put = keys && putKeysBack(keys, BUILD_DIR);
    if (!put) console.log("There are no keys beside this copy. If this computer made keys of its own, the answers in it can't be checked here.");
    else if (put.changed) console.log(`The keys that its answers are checked with are back too.${put.setAside ? ` The ones before are kept in ${put.setAside}` : ""}`);
    console.log("Phones and dashboards that saw a later state of the audit log will say that entries are missing.");
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`error: ${(error as Error).message}`);
  process.exitCode = 1;
}
