// One copy of the database, in a thread of its own (backup.ts).

import { parentPort, workerData } from "node:worker_threads";
import { copyDatabase } from "./backup.ts";

const { from, to } = workerData as { from: string; to: string };
try {
  copyDatabase(from, to);
  parentPort!.postMessage(null);
} catch (error) {
  parentPort!.postMessage((error as Error).message);
}
