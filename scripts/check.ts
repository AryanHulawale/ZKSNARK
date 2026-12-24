// Check a receipt: a file a verifier saved, holding one answer and everything it takes to
// check it. Works without a server, a database or a network, so it doesn't matter who
// passed the file on.
//
//   npm run check -- <file>
//
// Ends with status 0 if the answer holds, 1 if it doesn't, 2 if the file isn't a receipt.
// It uses this copy's own circuit key (circuits/build/geofence_vkey.json).

import { readFileSync } from "node:fs";
import { gateText, provedText } from "../apps/web/src/shared/answerText.ts";
import { onRecordText, ORDER_UNSHOWN } from "../apps/web/src/shared/auditText.ts";
import { day, findingsText, LEVEL, sentence } from "../apps/web/src/shared/format.ts";
import { circuitFingerprint, fingerprint } from "../packages/core/src/device.ts";
import { checkReceipt, readReceipt } from "../packages/core/src/receipt.ts";
import { artifacts, shutdown, verify } from "../packages/core/src/zk.ts";

const [file, ...rest] = process.argv.slice(2);
if (!file || rest.length > 0) {
  console.error("usage:\n  npm run check -- <file>");
  process.exit(2);
}

let text = "";
try {
  text = readFileSync(file, "utf8");
} catch (error) {
  console.error(`Can't read the file: ${(error as Error).message}`);
  process.exit(2);
}
const receipt = readReceipt(text);
if (!receipt) {
  console.error("That file isn't a QueryGuard receipt.");
  process.exit(2);
}

const verdict = await checkReceipt(receipt, verify);
await shutdown();
if (!verdict.valid) {
  console.log(`It doesn't hold. ${verdict.reason}`);
  process.exitCode = 1;
} else {
  const { result, edition } = receipt;
  const { verifier, authorizer } = verdict;
  const a = result.assurance!;
  const row = (name: string, value: string) => console.log(`  ${name.padEnd(12)}${value}`);
  console.log(result.state === "proved" ? "It holds." : "It holds, and the answer was Denied: the proof is right, but the evidence behind it wasn't good enough.");
  row("Asked by", `${verifier.name}, ${verifier.organisation} (${verifier.verifierId}), for ${result.purpose}`);
  row("Asked on", day(result.issuedAt));
  row("Phone", result.deviceId);
  row("Proved", provedText(result, edition.registry.zones));
  row("Assurance", `${LEVEL[a.level]}, ${a.score} of 100${a.findings.length ? `. Found ${findingsText(a.findings)}` : ""}`);
  const gate = gateText(a, result.issuedAt);
  if (gate) row("", gate);
  if (a.site) row("Site code", sentence(a.site === "seen" ? "scanned on the site's screen" : "none came, and this zone needs one"));
  row("Order", verdict.head ? onRecordText(receipt.log!) : ORDER_UNSHOWN);
  console.log("Compare these with what the admin tells you:");
  row("Rules", `edition ${edition.registry.version}, signed by ${await fingerprint(authorizer)}`);
  if (verdict.head) row("Server's log", `signed by ${await fingerprint(edition.registry.logKey!)}, up to entry ${verdict.head.size} on ${day(verdict.head.time)}`);
  row("Circuit key", await circuitFingerprint(JSON.parse(readFileSync(artifacts("geofence").vkey, "utf8"))));
}
