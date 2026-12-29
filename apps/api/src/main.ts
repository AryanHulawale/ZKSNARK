// Start the QueryGuard server, and the web app if it has been built: npm run api
//
// `npm start` builds the web app first; `npm run dev` starts this next to the pages.

import { existsSync } from "node:fs";
import path from "node:path";
import { buildApp } from "./app.ts";
import { BackupSchedule } from "./backup.ts";
import { settingsOrExit, WEB_ROOT } from "./config.ts";
import { openDatabase } from "./database.ts";
import { Door } from "./door.ts";
import { Hooks } from "./hooks.ts";
import { Limiter } from "./limits.ts";
import { Metrics } from "./metrics.ts";
import { Server } from "../../../packages/core/src/server.ts";
import type { SqliteStore } from "../../../packages/core/src/store.ts";
import { BUILD_DIR, notBuilt, shutdown } from "../../../packages/core/src/zk.ts";

const settings = settingsOrExit();
const { database, host, port, stopWithParent } = settings;

function giveUp(problem: string): never {
  console.error(`\nQueryGuard didn't start. ${problem}\n`);
  process.exit(1);
}

if ((await notBuilt()).length > 0) giveUp("The circuits aren't built yet, or are from another version: run `npm run build` first (a few minutes, once).");

let store: SqliteStore;
try {
  store = openDatabase(database);
} catch (error) {
  giveUp((error as Error).message);
}
const now = () => Math.floor(Date.now() / 1000);
const server = new Server({ now, store });
const hooks = new Hooks({ store, now, ownHosts: settings.hookHosts, say: (line) => app.log.error(line) });
const webRoot = existsSync(path.join(WEB_ROOT, "index.html")) ? WEB_ROOT : undefined;
const { tiles } = settings;
const logger = { level: settings.logLevel };
const limiter = settings.limits ? new Limiter() : undefined;
const metrics = settings.metricsToken ? new Metrics({ token: settings.metricsToken }) : undefined;
const backups = settings.backups && new BackupSchedule({ ...settings.backups, file: database, keys: BUILD_DIR, say: (line, failed) => (failed ? app.log.error(line) : app.log.info(line)) });
// In development the pages come from another server, so there is nothing to let phones in to.
const door =
  webRoot === undefined || stopWithParent
    ? undefined
    : new Door({ app: (https) => buildApp({ server, webRoot, logger, limiter, tiles, https }), file: path.join(path.dirname(database), "certificate.json"), host: settings.doorHost, port: settings.doorPort });
const app = buildApp({
  server,
  webRoot,
  localAdmin: settings.localAdmin,
  door,
  hooks,
  logger,
  limiter,
  metrics,
  trustProxy: settings.trustProxy,
  tiles,
  figures: () => ({ backup_age_seconds: backups?.ageSeconds() }),
});

try {
  await app.listen({ host, port });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
  giveUp(`Another program is using port ${port}: close it, or set PORT to another number.`);
}
backups?.start();
hooks.start();
if (!stopWithParent && settings.localAdmin) {
  console.log(webRoot ? `\nQueryGuard is running: open http://localhost:${port}` : `\nThe QueryGuard server is running on port ${port}, without the web app: use \`npm start\` or \`npm run dev\`.`);
  console.log(`Its data is in ${database}\nPress Ctrl+C to stop it.\n`);
}

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  // Whatever is under way gets ten seconds to finish.
  setTimeout(() => process.exit(1), 10_000).unref();
  await door?.close();
  await Promise.all([app.close(), hooks.stop()]);
  await backups?.stop();
  store.close();
  await shutdown();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
// The pages' server holds the other end of this pipe, so it closes even if that one is killed.
if (stopWithParent) process.stdin.on("end", stop).on("error", stop).resume();
