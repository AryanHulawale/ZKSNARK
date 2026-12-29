// The one-file client (scripts/client.ts): a library to import, and a command to run.

import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli.ts";

export * from "./client.ts";

// It is the command if it was started itself, and not as a part of another program's file.
const [, started] = process.argv;
if (started && /^queryguard/.test(path.basename(started)) && realpathSync(started) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
