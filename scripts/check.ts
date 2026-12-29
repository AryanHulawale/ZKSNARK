// Check a receipt: a file a verifier saved, holding one answer and everything it takes to
// check it. Works without a server, a database or a network, so it doesn't matter who
// passed the file on.
//
//   npm run check -- <file>
//
// Ends with status 0 if the answer holds, 1 if it doesn't, 2 if the file isn't a receipt.
// It uses this copy's own circuit key. The client's one file does the same without this
// copy: node queryguard-client.mjs check <file>

import { main } from "../packages/client/src/cli.ts";

process.exitCode = await main(["check", ...process.argv.slice(2)]);
