// A QueryGuard server inside this page. One kind is kept in this browser, for somebody using
// the public website without an account: their zones, phones and answers never leave it. The
// other lasts only as long as the page has it open, for the demo.

import type { Groth16Proof } from "snarkjs";
import type { CircuitName } from "#core/circuit.ts";
import { MemoryStore, newStoreData, type StoreData } from "#core/memoryStore.ts";
import { Service } from "#core/service.ts";
import type { Call, Reply } from "../shared/http.ts";
import { verifyProof } from "../shared/proofs.ts";
import { openStorage, type Storage } from "../shared/storage.ts";
import { answer, type Method } from "./routes.ts";

const seconds = () => Math.floor(Date.now() / 1000);
const verify = async (signals: string[], proof: Groth16Proof, circuit: CircuitName = "geofence") => (await verifyProof(circuit))(signals, proof);

const ask = async <T>(service: Service, method: Method, url: string, { body, headers = {} }: Parameters<Call>[2] = {}) =>
  (await answer(service, { method, url, body, headers })) as Reply<T>;

// For the demo.
export function passingServer(now: () => number = seconds): { service: Service; call: Call } {
  const service = new Service({ now, store: new MemoryStore(), verify });
  const call: Call = (method, url, options) => ask(service, method, url, options);
  return { service, call };
}

type Kept = { version: number; data: StoreData };

// The one kept in this browser. Any of its tabs may ask, one at a time: each looks first
// whether another has changed anything, and what it changes is on disk before the answer
// comes back.
export function keptServer(storage: Storage, alone: <T>(work: () => Promise<T>) => Promise<T>, now: () => number = seconds): { call: Call; service: Service } {
  const store = new MemoryStore();
  const service = new Service({ now, store, verify });
  let version = 0;
  let changes = 0;

  const call: Call = <T>(method: Method, url: string, options?: Parameters<Call>[2]) =>
    alone(async () => {
      const latest = (await storage.read<number>("version")) ?? 0;
      if (latest !== version || store.changes !== changes) {
        // Another tab was here, or a change of this one's was never kept.
        const kept = latest > 0 ? await storage.read<Kept>("server") : undefined;
        store.data = kept?.data ?? newStoreData();
        version = kept?.version ?? 0;
        changes = store.changes;
      }
      const reply = await ask<T>(service, method, url, options);
      if (store.changes !== changes) {
        await storage.writeAll(new Map<string, unknown>([["version", version + 1], ["server", { version: version + 1, data: store.data } satisfies Kept]]));
        version += 1;
        changes = store.changes;
      }
      return reply;
    });
  return { call, service };
}

let own: Call | undefined;

export function thisBrowsersServer(): Call {
  if (own) return own;
  const storage = openStorage("queryguard-server");
  const { call, service } = keptServer(storage, (work) => navigator.locks.request("queryguard-server", work) as ReturnType<typeof work>);
  // Site screens that wait to be linked are never stored, so the tabs tell each other of them.
  const tabs = new BroadcastChannel("queryguard-sites");
  tabs.onmessage = ({ data }: MessageEvent<{ publicKey: string; name: string }>) => void service.siteScreen(data.publicKey, data.name).catch(() => {});
  own = async (method, url, options) => {
    if (method === "POST" && url === "/api/sites") tabs.postMessage(options?.body);
    return call(method, url, options);
  };
  void storage.keep().catch(() => {});
  return own;
}
