// Verifier accounts, from the command line. The admin console does all of this too.
//
//   npm run verifier -- add <verifier-id> "<name>" ["<organisation>"]
//                                       create one and print its token (shown once)
//   npm run verifier -- token <verifier-id>
//                                       replace its token; the old one stops working
//   npm run verifier -- list            list the accounts
//
// An account can sign in but not ask: that takes the authorizer's approval, in the admin
// console. The verifiers of one organisation share its budget; without one named, a
// verifier is its own organisation.
//
// Uses the API's database (data/queryguard.db, or the file named by QG_DB).

import { settingsOrExit } from "../apps/api/src/config.ts";
import { openDatabase } from "../apps/api/src/database.ts";
import { Server } from "../packages/core/src/server.ts";

const USAGE = `usage:
  npm run verifier -- add <verifier-id> "<name>" ["<organisation>"]
  npm run verifier -- token <verifier-id>
  npm run verifier -- list`;

function showToken(token: string) {
  console.log("Its token is shown only this once. Keep it secret; it signs the dashboard in:");
  console.log(`  ${token}`);
}

const [command, ...args] = process.argv.slice(2);
const store = openDatabase(settingsOrExit().database);
const server = new Server({ now: () => Math.floor(Date.now() / 1000), store });

try {
  if (command === "add" && (args.length === 2 || args.length === 3)) {
    const [verifierId, name, organisation] = args;
    const token = await server.createVerifier(verifierId, name, organisation);
    console.log(`Created verifier ${verifierId} (${name.trim()}).`);
    showToken(token);
  } else if (command === "token" && args.length === 1) {
    const token = await server.renewToken(args[0]);
    console.log(`Replaced the token of ${args[0]}. The old one no longer works.`);
    showToken(token);
  } else if (command === "list") {
    const verifiers = await server.verifiers();
    if (verifiers.length === 0) console.log("No verifiers yet.");
    for (const v of verifiers) console.log(`${v.verifierId.padEnd(40)} ${v.name} (${v.organisation})`);
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`error: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  store.close();
}
