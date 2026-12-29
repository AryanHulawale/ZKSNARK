// How the phone's history is kept in its browser: each batch once, and never half of a change.

import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDeviceKeyPair, keysFromPair } from "../packages/core/src/device.ts";
import { ProverDevice, type ProverState } from "../packages/core/src/prover.ts";
import { prove } from "../packages/core/src/zk.ts";
import { History } from "../apps/web/src/phone/history.ts";
import { memoryStorage, type Storage } from "../apps/web/src/shared/storage.ts";
import { SITE, T0 } from "./helpers.ts";

const phoneWith = async (batches: number) => {
  const phone = new ProverDevice(await keysFromPair(await generateDeviceKeyPair()), prove);
  for (let k = 0; k < batches; k++) await sealOne(phone, k);
  return phone;
};

async function sealOne(phone: ProverDevice, k: number, late = false) {
  for (let t = 0; t < 60; t += 10) phone.record(SITE.lat, SITE.lon, T0 + k * 60 + t, { accuracy: 8 });
  const { root } = await phone.closeBatch();
  phone.accepted(root, k + 1, late);
}

// A storage that notes what is written to it.
function watched() {
  const memory = memoryStorage();
  const writes: Map<string, unknown>[] = [];
  const keep: Storage = {
    ...memory,
    write: (key, value) => keep.writeAll(new Map([[key, value]])),
    writeAll: async (values) => {
      writes.push(new Map(values));
      await memory.writeAll(values);
    },
  };
  return { keep, writes };
}

const same = (a: Partial<ProverState> | undefined, b: ProverState) => assert.deepEqual(a, b);

test("what a phone holds comes back as it was, in the order it happened", async () => {
  const { keep } = watched();
  const phone = await phoneWith(3);
  await sealOne(phone, 3, true);
  phone.record(SITE.lat, SITE.lon, T0 + 300);
  await phone.closeBatch(); // not sent yet
  phone.record(SITE.lat, SITE.lon, T0 + 310);
  await new History(keep).save(phone.state);
  const back = await new History(keep).load();
  same(back, phone.state);
  assert.deepEqual([back?.batches?.length, back?.batches?.[3].late, back?.unsent?.length, back?.open?.length], [4, true, 1, 1]);
});

test("nothing is kept yet on a new phone", async () => {
  assert.equal(await new History(memoryStorage()).load(), undefined);
});

test("a reading writes only the readings that are open, not the batches from before", async () => {
  const { keep, writes } = watched();
  const history = new History(keep);
  const phone = await phoneWith(5);
  await history.save(phone.state);
  assert.equal(writes[0].size, 6);
  phone.record(SITE.lat, SITE.lon, T0 + 400);
  await history.save(phone.state);
  assert.deepEqual([...writes[1].keys()], ["state"]);
  assert.deepEqual(Object.keys(writes[1].get("state") as object).filter((k) => /batches|unsent/.test(k)), []);
});

test("a batch is written when it's sealed and when the server has it, and deleted when its time is up", async () => {
  const { keep, writes } = watched();
  const history = new History(keep);
  const phone = await phoneWith(1);
  await history.save(phone.state);
  phone.record(SITE.lat, SITE.lon, T0 + 100);
  const { root } = await phone.closeBatch();
  await history.save(phone.state);
  assert.deepEqual([...writes[1].keys()], ["state", `batch:${root}`]);
  phone.accepted(root, 2);
  await history.save(phone.state);
  assert.deepEqual([...writes[2].keys()], ["state", `batch:${root}`]);
  const first = `batch:${phone.state.batches[0].tree.root}`;
  assert.equal(phone.forgetBefore(T0 + 90), 1);
  await history.save(phone.state);
  assert.deepEqual([...writes[3]].filter(([key]) => key !== "state"), [[first, undefined]]);
  assert.equal((await keep.readAll("batch:")).size, 1);
  same(await new History(keep).load(), phone.state);
});

test("a write that fails is made up for by the next", async () => {
  const { keep, writes } = watched();
  let full = true;
  const history = new History({ ...keep, writeAll: (values) => (full ? Promise.reject(new Error("no room")) : keep.writeAll(values)) });
  const phone = await phoneWith(2);
  await assert.rejects(history.save(phone.state), /no room/);
  full = false;
  await history.save(phone.state);
  assert.equal(writes[0].size, 3);
  same(await new History(keep).load(), phone.state);
});

test("a history from before, all in one piece, is taken over", async () => {
  const { keep, writes } = watched();
  const phone = await phoneWith(3);
  await keep.write("state", phone.state);
  const history = new History(keep);
  same(await history.load(), phone.state);
  await history.save(phone.state);
  assert.equal(writes[1].size, 4, "each batch gets its own record, in the same go");
  same(await new History(keep).load(), phone.state);
});

test("a storage writes several values or none, deletes with undefined, and reads by the start of a key", async () => {
  const keep = memoryStorage();
  await keep.writeAll(new Map<string, unknown>([["a:1", 1], ["a:2", 2], ["b:1", 3]]));
  assert.deepEqual(await keep.readAll("a:"), new Map([["a:1", 1], ["a:2", 2]]));
  await keep.writeAll(new Map<string, unknown>([["a:1", undefined], ["b:1", 4]]));
  assert.deepEqual([await keep.readAll("a:"), await keep.read("b:1")], [new Map([["a:2", 2]]), 4]);
});
