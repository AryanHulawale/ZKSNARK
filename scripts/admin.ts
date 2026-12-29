// The authorizer, from the command line.
//
//   npm run admin -- setup    print a one-time code for the admin console
//
// Whoever enters the code in the admin console within 15 minutes becomes the authorizer:
// the key their browser makes signs the registry from then on. Uses the API's database
// (data/queryguard.db, or the file named by QG_DB).

import { settingsOrExit } from "../apps/api/src/config.ts";
import { openDatabase } from "../apps/api/src/database.ts";
import { fingerprint } from "../packages/core/src/device.ts";
import { Server } from "../packages/core/src/server.ts";

const [command, ...rest] = process.argv.slice(2);
if (command !== "setup" || rest.length > 0) {
  console.error("usage:\n  npm run admin -- setup");
  process.exit(2);
}

const store = openDatabase(settingsOrExit().database);
const server = new Server({ now: () => Math.floor(Date.now() / 1000), store });
const current = await server.authorizer();
const code = await server.newSetupCode();
store.close();

if (current) {
  console.log(`This server already has an admin, with the key ${await fingerprint(current)}.`);
  console.log("Using this code replaces it: its rules stop counting on this server, and each phone");
  console.log("keeps to the ones it has until its owner accepts the new key.");
  console.log();
}
console.log("Setup code, good once and for 15 minutes. Enter it in the admin console (/admin):");
console.log(`  ${code}`);
