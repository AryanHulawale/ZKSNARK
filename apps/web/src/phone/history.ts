// What the phone recorded and sealed, as this browser keeps it. Every batch is a record of
// its own, written when it is sealed and once more when the server has it: after a day there
// are over a thousand, and the rest changes with every reading.

import type { Batch } from "#core/commitment.ts";
import type { AcceptedBatch, ProverState } from "#core/prover.ts";
import type { Storage } from "../shared/storage.ts";

const BATCH = "batch:";

type Kept = { batch: AcceptedBatch; sent: boolean };

export class History {
  readonly #keep: Storage;
  readonly #written = new Map<string, Batch>(); // the batches that are kept, by their keys

  constructor(keep: Storage) {
    this.#keep = keep;
  }

  async load(): Promise<Partial<ProverState> | undefined> {
    const state = await this.#keep.read<Partial<ProverState>>("state"); // an older version of this app kept the batches in it
    const kept = await this.#keep.readAll<Kept>(BATCH);
    for (const [key, { batch }] of kept) this.#written.set(key, batch);
    const inOrder = [...kept.values()].sort((a, b) => a.batch.tFrom - b.batch.tFrom);
    const those = (sent: boolean) => inOrder.filter((k) => k.sent === sent).map((k) => k.batch);
    return state && { ...state, unsent: [...(state.unsent ?? []), ...those(false)], batches: [...(state.batches ?? []), ...those(true)] };
  }

  async save({ unsent, batches, ...rest }: ProverState): Promise<void> {
    const kept = (list: AcceptedBatch[], sent: boolean) => list.map((batch): [string, Kept] => [BATCH + batch.tree.root, { batch, sent }]);
    const now = new Map([...kept(batches, true), ...kept(unsent, false)]);
    const changes = new Map<string, unknown>([["state", rest]]);
    for (const [key, value] of now) if (this.#written.get(key) !== value.batch) changes.set(key, value);
    for (const key of this.#written.keys()) if (!now.has(key)) changes.set(key, undefined);
    await this.#keep.writeAll(changes);
    this.#written.clear();
    for (const [key, { batch }] of now) this.#written.set(key, batch);
  }
}
