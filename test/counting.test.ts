// How a phone is counted: when it sends its mark, and when it sends nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { countIn, momentFor, type Counting } from "../packages/core/src/counting.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { bareShape } from "../packages/core/src/geo.ts";
import { QueryGuard } from "../packages/core/src/guard.ts";
import { signHeadcount, type Mark } from "../packages/core/src/headcount.ts";
import { ProverDevice, type Prove } from "../packages/core/src/prover.ts";
import { DEFAULT_POLICY, signRegistry } from "../packages/core/src/registry.ts";
import type { OpenHeadcount } from "../packages/core/src/wire.ts";
import { NORTH, PURPOSE, SITE, T0 } from "./helpers.ts";

const NOW = T0 + 400;
const DESK = "desk";
const PROOF = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };

// A phone that stood `north` metres from the site's centre and lets the desk ask, and a
// headcount with six other phones on its list.
async function counting(north = 30, others = 6) {
  const [authorizer, desk] = [await createDeviceKeys(), await createDeviceKeys()];
  const credential = { verifierId: DESK, name: "Desk", organisation: "Site A", purposes: [PURPOSE], publicKey: desk.publicKey, expiresAt: T0 + 1e6 };
  const registry = await signRegistry(authorizer, { version: 1, issuedAt: T0, policy: DEFAULT_POLICY, zones: [SITE], verifiers: [credential] });
  const proved: unknown[] = [];
  const prove: Prove = async (_input, circuit) => (proved.push(circuit), { proof: PROOF });
  const phone = new ProverDevice(await createDeviceKeys(), prove);
  const guard = new QueryGuard(phone.deviceId);
  await guard.learn(authorizer.publicKey, registry);
  guard.consent(DESK, true, T0);
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat + north * NORTH, SITE.lon, t);
  const { root } = await phone.closeBatch();
  phone.accepted(root, 1);
  const asked = { verifierId: DESK, zone: bareShape(SITE), purpose: PURPOSE, tStart: T0, tEnd: T0 + 399, issuedAt: NOW, closesAt: NOW + 600 };
  const headcount: OpenHeadcount = { ...(await signHeadcount(desk, asked)), phones: others + 1 };
  const list = [phone.entryFor(root), ...Array.from({ length: others }, (_, i) => BigInt(1000 + i))].map(String);

  const happened: string[] = [];
  const marks: Mark[] = [];
  let clock = NOW;
  const run = (change: Partial<Counting> = {}) =>
    countIn({
      phone,
      guard,
      headcount,
      now: () => clock,
      entries: async () => (happened.push("list"), list),
      send: async (mark) => (happened.push("sent"), marks.push(mark), { ok: true }),
      save: async () => void happened.push(`saved ${guard.state.counted.map((c) => (c.done ? "done" : "open")).join()}`),
      ...change,
    });
  return { phone, guard, headcount, list, root, happened, marks, proved, run, at: (t: number) => void (clock = t) };
}

test("the moment to send is anywhere in the time left, short of the very end", () => {
  const h = { closesAt: NOW + 600 };
  const moments = Array.from({ length: 400 }, () => momentFor(h, NOW));
  assert.ok(moments.every((t) => t >= NOW && t <= NOW + 585), `${Math.min(...moments)}..${Math.max(...moments)}`);
  for (const from of [0, 150, 300, 450]) assert.ok(moments.some((t) => t >= NOW + from && t < NOW + from + 135), `none in the part from ${from} s`);
  assert.ok(moments.some((t) => !Number.isInteger(t)), "in step with the second the phone last spoke to the server");
  assert.equal(momentFor(h, NOW + 590), NOW + 590); // hardly any time left: now
  assert.equal(momentFor(h, NOW + 700), NOW + 700);
});

test("a phone that was there is counted, and has written so down before anything is sent", async () => {
  const w = await counting();
  assert.equal(await w.run(), "counted");
  assert.deepEqual(w.happened, ["list", "saved open", "sent", "saved done"]);
  assert.deepEqual(w.proved, ["headcount"]);
  assert.equal(await w.run(), "ignored"); // once is enough
  assert.equal(w.marks.length, 1);
});

test("a phone that wasn't there asks for the list all the same, and sends nothing", async () => {
  const w = await counting(400);
  assert.equal(await w.run(), "not-there");
  assert.deepEqual(w.happened, ["list", "saved open", "saved done"]);
  assert.equal(await w.run(), "ignored");
});

test("one whose batch isn't on the list isn't counted", async () => {
  const w = await counting();
  const others = w.list.slice(1);
  assert.equal(await w.run({ entries: async () => [...others, "5"] }), "not-listed");
  assert.deepEqual([w.marks.length, w.proved.length], [0, 0]);
});

test("one with two batches there is counted from the second, if only that is on the list", async () => {
  const w = await counting();
  for (let t = T0 + 310; t < T0 + 400; t += 10) w.phone.record(SITE.lat, SITE.lon, t);
  const second = await w.phone.closeBatch();
  w.phone.accepted(second.root, 2);
  assert.equal(await w.run({ entries: async () => [...w.list.slice(1), `${w.phone.entryFor(second.root)}`] }), "counted");
});

test("a list with too few others to hide among gets no mark", async () => {
  const short = await counting();
  assert.equal(await short.run({ entries: async () => short.list.slice(0, 6) }), "bad-list");
  const padded = await counting();
  assert.equal(await padded.run({ entries: async () => [...padded.list.slice(0, 5), padded.list[1], padded.list[2], padded.list[3]] }), "bad-list");
  const own = await counting();
  // Its own other batches don't hide it.
  for (let t = T0 + 301; t < T0 + 400; t += 10) own.phone.record(SITE.lat, SITE.lon, t);
  const more = await own.phone.closeBatch();
  own.phone.accepted(more.root, 2);
  assert.equal(await own.run({ entries: async () => [`${own.phone.entryFor(more.root)}`, ...own.list.slice(0, 6)] }), "bad-list");
  assert.deepEqual([short.marks.length, padded.marks.length, own.marks.length], [0, 0, 0]);
});

test("nothing is asked for or sent once the owner's permission is gone", async () => {
  const w = await counting();
  w.guard.consent(DESK, false, NOW);
  assert.equal(await w.run(), "ignored");
  assert.deepEqual(w.happened, []);
});

test("if the server can't be reached, trying again counts the phone once", async () => {
  const w = await counting();
  const broken = async () => {
    throw new Error("offline");
  };
  await assert.rejects(w.run({ entries: broken }), /offline/);
  assert.equal(w.guard.state.counted.length, 0);
  await assert.rejects(w.run({ send: broken }), /offline/);
  assert.equal(await w.run(), "counted");
  assert.deepEqual(w.guard.state.counted.map((c) => [c.headcountId, c.done]), [[w.headcount.headcountId, true]]);
});

test("a headcount that closed meanwhile, or a server that won't take the mark, ends it", async () => {
  const closed = await counting();
  assert.equal(await closed.run({ entries: async () => undefined }), "closed");
  const late = await counting();
  assert.equal(await late.run({ send: async () => ({ ok: false, reason: "expired" }) }), "closed");
  assert.equal(await late.run(), "ignored");
  const other = await counting(); // the server checks against another list than the one it gave this phone
  assert.equal(await other.run({ send: async () => ({ ok: false, reason: "invalid-proof" }) }), "bad-list");
  assert.equal(await other.run(), "ignored");
});
