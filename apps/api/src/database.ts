// The server's database, opened the same way by the server and the commands. A file from an
// earlier version is kept, under another name, and a new one takes its place.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { openStore, type SqliteStore } from "../../../packages/core/src/store.ts";
import { DATABASE } from "./config.ts";

export function openDatabase(): SqliteStore {
  mkdirSync(path.dirname(DATABASE), { recursive: true });
  const { store, setAside } = openStore(DATABASE);
  if (setAside) console.log(`\nThis version of QueryGuard keeps its data differently, so it starts with an empty database.\nThe earlier one is kept in ${setAside}`);
  return store;
}
