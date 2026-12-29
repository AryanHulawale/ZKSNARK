// The keys that proofs are checked with, one for each circuit, as this copy's build made
// them. In the one-file client they are part of the file (scripts/client.ts), so that what a
// proof means doesn't depend on any server's word.

import { readFileSync } from "node:fs";
import type { CircuitName } from "../../core/src/circuit.ts";
import { artifacts } from "../../core/src/zk.ts";

export const keyOf = (circuit: CircuitName): object => JSON.parse(readFileSync(artifacts(circuit).vkey, "utf8")) as object;
