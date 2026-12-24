// Start the QueryGuard server, and the web app if it has been built: npm run api
//
// `npm start` builds the web app first; `npm run dev` starts this next to the pages.

import { existsSync } from "node:fs";
import path from "node:path";
import { buildApp } from "./app.ts";
import { CERTIFICATE, DATABASE, DOOR_HOST, DOOR_PORT, HOST, LOCAL_ADMIN, PORT, STOP_WITH_PARENT, WEB_ROOT } from "./config.ts";
import { openDatabase } from "./database.ts";
import { Door } from "./door.ts";
import { Server } from "../../../packages/core/src/server.ts";
import type { SqliteStore } from "../../../packages/core/src/store.ts";
import { CIRCUITS } from "../../../packages/core/src/circuit.ts";
import { artifacts, shutdown } from "../../../packages/core/src/zk.ts";

function giveUp(problem: string): never {
  console.error(`\nQueryGuard didn't start. ${problem}\n`);
  process.exit(1);
}

const { r1cs: _, ...needed } = artifacts("geofence");
if (![...Object.values(needed), ...CIRCUITS.map((name) => artifacts(name).vkey)].every((file) => existsSync(file))) {
  giveUp("The circuits aren't built yet: run `npm run build` first (about 10 minutes, once).");
}

let store: SqliteStore;
try {
  store = openDatabase();
} catch (error) {
  giveUp((error as Error).message);
}
const server = new Server({ now: () => Math.floor(Date.now() / 1000), store });
const webRoot = existsSync(path.join(WEB_ROOT, "index.html")) ? WEB_ROOT : undefined;
const logger = { level: process.env.QG_LOG ?? "error" };
// In development the pages come from another server, so there is nothing to let phones in to.
const door = webRoot === undefined || STOP_WITH_PARENT ? undefined : new Door({ app: (https) => buildApp({ server, webRoot, logger, https }), file: CERTIFICATE, host: DOOR_HOST, port: DOOR_PORT });
const app = buildApp({ server, webRoot, localAdmin: LOCAL_ADMIN, door, logger });

try {
  await app.listen({ host: HOST, port: PORT });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
  giveUp(`Another program is using port ${PORT}: close it, or set PORT to another number.`);
}
if (!STOP_WITH_PARENT) {
  console.log(webRoot ? `\nQueryGuard is running: open http://localhost:${PORT}` : `\nThe QueryGuard server is running on port ${PORT}, without the web app: use \`npm start\` or \`npm run dev\`.`);
  console.log(`Its data is in ${DATABASE}\nPress Ctrl+C to stop it.\n`);
}

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await door?.close();
  await app.close();
  store.close();
  await shutdown();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
// The pages' server holds the other end of this pipe, so it closes even if that one is killed.
if (STOP_WITH_PARENT) process.stdin.on("end", stop).on("error", stop).resume();
