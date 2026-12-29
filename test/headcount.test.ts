// Anonymous headcounts, end to end: how many phones were in a zone, and nothing about which.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fromBase64url } from "../packages/core/src/bytes.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { checkHeadcount } from "../packages/core/src/check.ts";
import { commitmentMessage } from "../packages/core/src/commitment.ts";
import {
  batchesThatCount,
  FEWEST_PHONES,
  fieldOf,
  headcountClaim,
  LEAST_SHOWN,
  memberMessage,
  MOST_ENTRIES,
  MOST_FROM_ONE,
  openFits,
  shownCount,
  signHeadcount,
  verifyHeadcount,
  windowFits,
  type Headcount,
  type SignedHeadcount,
} from "../packages/core/src/headcount.ts";
import { publicSignals } from "../packages/core/src/circuit.ts";
import { bareShape } from "../packages/core/src/geo.ts";
import { QueryGuard } from "../packages/core/src/guard.ts";
import { CLEAN } from "../packages/core/src/integrity.ts";
import { FIELD } from "../packages/core/src/poseidon.ts";
import { ProverDevice, type FixInfo } from "../packages/core/src/prover.ts";
import type { Server } from "../packages/core/src/server.ts";
import { prove, shutdown, verify } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { DAY, PURPOSE, SITE, T0, type Asker } from "./helpers.ts";
import { COLABA, registeredPhone, sendBatch, VERIFIER, walk, world, type World } from "./site.ts";

const FAR = 400; // metres north of the site's centre: outside it, and inside Colaba

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

const headcountFrom = (desk: Pick<Asker, "verifierId" | "keys">, now: number, about: Partial<Headcount> = {}): Promise<SignedHeadcount> =>
  signHeadcount(desk.keys, {
    verifierId: desk.verifierId,
    zone: bareShape(SITE),
    purpose: PURPOSE,
    tStart: T0,
    tEnd: T0 + 299,
    issuedAt: now,
    closesAt: now + 60,
    ...about,
  });

// A phone that agreed to be counted, standing `north` metres from the centre for the first
// five minutes.
async function member(server: Server, north: number, fix: FixInfo = {}): Promise<ProverDevice> {
  const phone = await registeredPhone(server);
  assert.deepEqual(await server.setMember(await phone.beCounted(true, T0)), { ok: true });
  walk(phone, T0, T0 + 300, north, 0, fix);
  return phone;
}

// Phones standing where `norths` says, with their batches sent, at T0 + 400.
async function crowd(norths: number[]) {
  const w = await world();
  const phones: ProverDevice[] = [];
  for (const north of norths) phones.push(await member(w.server, north));
  w.at(T0 + 310);
  for (const phone of phones) assert.equal((await sendBatch(w.server, phone)).ok, true);
  w.at(T0 + 400);
  return { ...w, phones };
}

async function counting(w: World, about: Partial<Headcount> = {}): Promise<SignedHeadcount> {
  const h = await headcountFrom(w.desk, w.server.now(), about);
  assert.deepEqual(await w.server.askHeadcount(h), { ok: true });
  return h;
}

const entriesOf = async (w: World, h: SignedHeadcount) => (await w.server.headcountEntries(h.headcountId))!.map(BigInt);
const resultOf = async (w: World, h: SignedHeadcount) => (await w.server.headcountResult(VERIFIER, h.headcountId))!;

// ---------------- the messages ----------------

test("a headcount's id and signature cover every part of it", async () => {
  const keys = await createDeviceKeys();
  const h = await headcountFrom({ verifierId: VERIFIER, keys }, T0);
  assert.equal(await verifyHeadcount(keys.publicKey, h), true);
  assert.ok(fieldOf(h.headcountId) < 2n ** 248n);
  const changes: Partial<SignedHeadcount>[] = [
    { verifierId: "someone-else" },
    { zone: { ...h.zone, radiusMetres: 200 } },
    { purpose: "Payroll" },
    { tStart: h.tStart + 1 },
    { tEnd: h.tEnd + 1 },
    { issuedAt: h.issuedAt + 1 },
    { closesAt: h.closesAt + 1 },
    { headcountId: (await headcountFrom({ verifierId: VERIFIER, keys }, T0 + 1)).headcountId },
    { signature: "junk" },
  ];
  for (const change of changes) assert.equal(await verifyHeadcount(keys.publicKey, { ...h, ...change }), false, Object.keys(change).join());
  assert.equal(fromBase64url(h.headcountId).length, 31, "too long for two headcounts to share one");
  assert.equal(await verifyHeadcount(keys.publicKey, { ...h, zone: null } as unknown as SignedHeadcount), false, "nonsense isn't an error");
});

test("a headcount's times are whole seconds", async () => {
  const h = await headcountFrom({ verifierId: VERIFIER, keys: await createDeviceKeys() }, T0 + 400);
  assert.deepEqual([windowFits(h), openFits(h)], [true, true]);
  for (const change of [{ tStart: T0 - 0.5 }, { tEnd: T0 + 299.5 }, { tEnd: Number.NaN }]) assert.equal(windowFits({ ...h, ...change }), false);
  for (const closesAt of [h.closesAt + 0.5, Number.NaN]) assert.equal(openFits({ ...h, closesAt }), false);
});

test("what a phone signs to be counted, or to be left out", () => {
  const deviceId = "a-phone";
  assert.equal(memberMessage({ deviceId, member: "5", time: T0 }), `queryguard/member/v1\na-phone\n5\n${T0}`);
  assert.equal(memberMessage({ deviceId, member: null, time: T0 }), `queryguard/member/v1\na-phone\nnone\n${T0}`);
});

test("a small number isn't shown, and nor is it that nearly all of the phones were there", () => {
  assert.equal(LEAST_SHOWN, 5);
  assert.equal(shownCount(4, 100), null);
  assert.equal(shownCount(5, 100), 5);
  assert.equal(shownCount(98, 100), 98);
  assert.equal(shownCount(99, 100), 98);
  assert.equal(shownCount(100, 100), 98);
  assert.equal(shownCount(6, 6), null); // four of six could be shown, which is too few
  assert.equal(shownCount(7, FEWEST_PHONES), 5);
});

test("only batches rated High, away from any rated Low, count", () => {
  const window = { tStart: 10_000, tEnd: 20_000 };
  const batch = (tFrom: number, change = {}) => ({ tFrom, tTo: tFrom + 60, receivedAt: tFrom + 61, integrity: { readings: 6, ...CLEAN, ...change } });
  const good = batch(12_000);
  const jumped = batch(17_000, { jumps: 1 });
  const coarse = batch(12_100, { coarse: 6 });
  assert.deepEqual(batchesThatCount(window, [good, coarse, batch(21_000), batch(9_900)]), [good]);
  assert.deepEqual(batchesThatCount(window, [good, jumped]), [good]); // more than an hour before the jump
  assert.deepEqual(batchesThatCount(window, [batch(14_000), jumped]), []);
  assert.deepEqual(batchesThatCount(window, [batch(19_000), batch(20_500, { jumps: 1 })]), []); // the jump came after the time asked about
});

// ---------------- asking ----------------

test("the server takes a headcount only from an approved verifier, for its purposes, about a registered zone", async () => {
  const w = await crowd(Array(7).fill(30));
  const now = w.server.now();
  const refuses = async (about: Partial<Headcount>, reason: string, desk: Pick<Asker, "verifierId" | "keys"> = w.desk) =>
    assert.deepEqual(await w.server.askHeadcount(await headcountFrom(desk, now, about)), { ok: false, reason }, reason);
  await refuses({ verifierId: "nobody" }, "not-approved");
  await refuses({}, "bad-signature", { verifierId: VERIFIER, keys: await createDeviceKeys() });
  await refuses({ purpose: "Payroll" }, "wrong-purpose");
  await refuses({ zone: { ...SITE, radiusMetres: 150 } }, "unknown-zone");
  await refuses({ issuedAt: now - 100 }, "stale-question");
  await refuses({ closesAt: now + 59 }, "stale-question");
  await refuses({ closesAt: now + 3601 }, "stale-question");
  await refuses({ tEnd: T0 + 298 }, "bad-window"); // under five minutes
  await refuses({ tStart: T0 - DAY }, "bad-window"); // over a day
  await refuses({ tEnd: now + 90 }, "bad-window"); // not over yet
  const h = await counting(w);
  assert.deepEqual(await w.server.askHeadcount(h), { ok: false, reason: "repeated" });
});

test("a zone that counts only with a code from its screen can't have a headcount", async () => {
  const w = await crowd(Array(7).fill(30));
  const { publicKey } = await createDeviceKeys();
  await w.office.publish({ zones: [{ ...SITE, siteKey: publicKey }] });
  assert.deepEqual(await w.server.askHeadcount(await headcountFrom(w.desk, w.server.now())), { ok: false, reason: "needs-code" });
});

test("a headcount needs enough phones that could be counted", async () => {
  const w = await world();
  const phones: ProverDevice[] = [];
  for (let i = 0; i < 6; i += 1) phones.push(await member(w.server, 30));
  // Three that don't make it seven: one that won't be counted, one that doesn't let the desk
  // ask, and one whose fixes are too good to be true.
  const shy = await registeredPhone(w.server);
  walk(shy, T0, T0 + 300, 30);
  const stranger = await ProverDevice.create(prove);
  await w.server.registerDevice(stranger.publicKey);
  assert.deepEqual(await w.server.setMember(await stranger.beCounted(true, T0)), { ok: true });
  walk(stranger, T0, T0 + 300, 30);
  const faker = await member(w.server, 30, { accuracy: 0.1 });
  w.at(T0 + 310);
  for (const phone of [...phones, shy, stranger, faker]) assert.equal((await sendBatch(w.server, phone)).ok, true);
  w.at(T0 + 320);
  const ask = async () => w.server.askHeadcount(await headcountFrom(w.desk, w.server.now()));
  assert.deepEqual(await ask(), { ok: false, reason: "too-few-phones" });
  assert.deepEqual(await w.server.setConsent(await stranger.consent(VERIFIER, "grant", T0 + 310)), { ok: true });
  assert.deepEqual(await ask(), { ok: true });
});

// `count` more batches of a phone, a second each and one after the other, straight into the
// server's database.
function pour(w: World, phone: ProverDevice, count: number) {
  const own = w.db.prepare("SELECT * FROM commitments WHERE device_id = ?").get(phone.deviceId) as Record<string, string | number | null>;
  const names = Object.keys(own);
  const insert = w.db.prepare(`INSERT INTO commitments (${names.join()}) VALUES (${names.map(() => "?").join()})`);
  w.db.exec("BEGIN");
  for (let i = 1; i <= count; i += 1) {
    const { least } = w.db.prepare("SELECT min(seq) AS least FROM commitments").get() as { least: number };
    const t = Number(own.t_to) + i;
    const more = { ...own, root: `${i}`, t_from: t, t_to: t, seq: Math.min(least, 0) - 1 };
    insert.run(...names.map((name) => more[name as keyof typeof more]));
  }
  w.db.exec("COMMIT");
}

test("one phone can't fill the list for all of them, or keep the server from its other work meanwhile", async () => {
  const w = await crowd(Array(7).fill(30));
  pour(w, w.phones[0], MOST_FROM_ONE + 500);
  w.at(T0 + 4000);
  let turns = 0;
  const others = setInterval(() => void (turns += 1), 1);
  const h = await counting(w, { tEnd: T0 + 3999 });
  clearInterval(others);
  assert.equal((await entriesOf(w, h)).length, MOST_FROM_ONE + 6);
  assert.ok(turns > 30, `anybody else had ${turns} turns`);
});

test("more batches than a list can hold are too many, and that is found out before the work is done", async () => {
  const full = Math.ceil(MOST_ENTRIES / MOST_FROM_ONE); // phones, each with as many as it may have
  const w = await crowd(Array(full).fill(30));
  for (const phone of w.phones) pour(w, phone, MOST_FROM_ONE);
  w.at(T0 + 4000);
  const h = await headcountFrom(w.desk, w.server.now(), { tEnd: T0 + 3999 });
  const began = performance.now();
  assert.deepEqual(await w.server.askHeadcount(h), { ok: false, reason: "too-many-batches" });
  assert.ok(performance.now() - began < 5000, "hashing that many takes far longer");
});

test("a batch rated Low within an hour keeps its phone out, though it lies outside the time asked about", async () => {
  const w = await crowd([...Array(9).fill(30)]);
  const [before, after] = w.phones;
  const later = T0 + 1500;
  walk(before, T0 + 500, T0 + 560, 30, 0, { accuracy: 0.5 }); // better than any phone can know
  w.at(T0 + 570);
  assert.equal((await sendBatch(w.server, before)).ok, true);
  for (const phone of w.phones) walk(phone, later, later + 300, 30);
  w.at(later + 310);
  for (const phone of w.phones) assert.equal((await sendBatch(w.server, phone)).ok, true);
  walk(after, later + 400, later + 460, 30, 0, { accuracy: 0.5 });
  w.at(later + 470);
  assert.equal((await sendBatch(w.server, after)).ok, true);
  const h = await counting(w, { tStart: later, tEnd: later + 299 });
  assert.equal((await entriesOf(w, h)).length, 7);
});

test("a phone that took back its number is left out of the next headcount", async () => {
  const w = await crowd(Array(7).fill(30));
  assert.equal((await entriesOf(w, await counting(w))).length, 7);
  assert.deepEqual(await w.server.setMember(await w.phones[0].beCounted(false, w.server.now())), { ok: true });
  assert.deepEqual(await w.server.askHeadcount(await headcountFrom(w.desk, w.server.now(), { closesAt: w.server.now() + 90 })), { ok: false, reason: "too-few-phones" });
});

test("a phone's choice to be counted is signed, and an old one can't be replayed", async () => {
  const w = await crowd([30]);
  const [phone] = w.phones;
  const now = w.server.now();
  const off = await phone.beCounted(false, now);
  assert.deepEqual(await w.server.setMember({ ...off, member: "5" }), { ok: false, reason: "bad-signature" });
  assert.deepEqual(await w.server.setMember({ ...off, deviceId: "x".repeat(22) }), { ok: false, reason: "unknown-device" });
  assert.deepEqual(await w.server.setMember(off), { ok: true });
  assert.deepEqual(await w.server.setMember(await phone.beCounted(true, now - 1)), { ok: false, reason: "stale-consent" });
  assert.deepEqual(await w.server.setMember(await phone.beCounted(true, now - 400)), { ok: false, reason: "stale-consent" });

  const another = await ProverDevice.create(prove); // which never said anything about it
  await w.server.registerDevice(another.publicKey);
  const says = async (time: number) => w.server.setMember(await another.beCounted(true, time));
  assert.deepEqual([await says(now - 301), await says(now - 300), await says(now + 301)], [{ ok: false, reason: "stale-consent" }, { ok: true }, { ok: false, reason: "stale-consent" }]);
});

test("a number that isn't one, from one phone, can't spoil a headcount for the rest", async () => {
  const w = await world();
  const keys = await createDeviceKeys();
  await w.server.registerDevice(keys.publicKey);
  const { deviceId } = keys;
  for (const member of ["x", "-1", "007", `${FIELD}`]) {
    const signature = await keys.sign(memberMessage({ deviceId, member, time: T0 }));
    assert.deepEqual(await w.server.setMember({ deviceId, member, time: T0, signature }), { ok: false, reason: "bad-number" }, member);
  }
  for (const root of ["x", "-1", "007", `${FIELD}`]) {
    const c = { deviceId, root, tFrom: T0, tTo: T0, integrity: { readings: 1, ...CLEAN }, witness: "none" };
    assert.deepEqual(await w.server.commit({ ...c, signature: await keys.sign(commitmentMessage(c)) }), { ok: false, reason: "bad-number" }, root);
  }
});

test("an organisation gets as many headcounts a day as questions about one phone", async () => {
  const w = await crowd(Array(7).fill(30));
  await w.office.publish({ policy: { ...w.office.registry().policy, budget: 2 } });
  await counting(w, { closesAt: w.server.now() + 60 });
  await counting(w, { closesAt: w.server.now() + 61 });
  const third = await headcountFrom(w.desk, w.server.now(), { closesAt: w.server.now() + 62 });
  assert.deepEqual(await w.server.askHeadcount(third), { ok: false, reason: "over-budget" });
  const { used, budget, nextAt } = await w.server.headcountsBy(VERIFIER);
  assert.deepEqual({ used, budget, nextAt }, { used: 2, budget: 2, nextAt: w.server.now() + DAY });
});

// ---------------- being counted ----------------

test("phones in the zone are counted, once each, and the verifier learns only how many", async () => {
  const w = await crowd([30, -40, 10, 0, 55, -20, FAR, FAR + 50]);
  const h = await counting(w);
  const entries = await entriesOf(w, h);
  assert.equal(entries.length, 8);
  assert.deepEqual(entries, [...entries].sort((a, b) => (a < b ? -1 : 1))); // not in the phones' order

  const marks = [];
  for (const phone of w.phones) marks.push(await phone.mark(h, entries));
  assert.deepEqual(marks.map(Boolean), [true, true, true, true, true, true, false, false]);
  w.at(T0 + 430);
  for (const mark of marks) if (mark) assert.deepEqual(await w.server.count(h.headcountId, mark), { ok: true });

  // The same phone again: a new proof, the same mark.
  const again = (await w.phones[0].mark(h, entries))!;
  assert.equal(again.nullifier, marks[0]!.nullifier);
  assert.notDeepEqual(again.proof, marks[0]!.proof);
  assert.deepEqual(await w.server.count(h.headcountId, again), { ok: true });

  // Until it closes the verifier learns nothing.
  const open = await resultOf(w, h);
  assert.deepEqual([open.state, open.count, open.marks], ["open", null, null]);
  w.at(h.closesAt + 1);
  const closed = await resultOf(w, h);
  assert.deepEqual([closed.state, closed.count, closed.marks?.length], ["closed", 6, 6]);

  // And it can check every one of them for itself.
  const verifyProof = (signals: string[], proof: Parameters<typeof verify>[1]) => verify(signals, proof, "headcount");
  const check = (r: typeof closed) => checkHeadcount(r, { verifyProof, ownKey: w.desk.keys.publicKey, zones: w.office.registry().zones });
  assert.deepEqual(await check(closed), { valid: true });
  const [first, second, ...rest] = closed.marks!;
  const wrong: [string, Partial<typeof closed>][] = [
    ["counted twice", { marks: [first, first, ...closed.marks!.slice(2)] }],
    ["one missing", { marks: closed.marks!.slice(1) }],
    ["a larger number", { count: 7 }],
    ["another phone's proof", { marks: [{ ...first, proof: second.proof }, second, ...rest] }],
    ["another list", { entriesRoot: "5" }],
    ["another zone", { zone: bareShape(COLABA) }],
  ];
  for (const [what, change] of wrong) assert.equal((await check({ ...closed, ...change })).valid, false, what);
  assert.equal((await check(open)).valid, false);

  // Nothing the server keeps with a mark says when it came, or whose it is.
  const columns = w.db.prepare("SELECT name FROM pragma_table_info('marks')").all().map((c) => c.name);
  assert.deepEqual(columns, ["headcount_id", "nullifier", "proof"]);
  const kept = JSON.stringify(closed) + JSON.stringify(entries.map(String));
  for (const phone of w.phones) assert.equal(kept.includes(phone.deviceId) || kept.includes(`${phone.member}`), false);
  // Its marks in two headcounts have nothing in common.
  const other = await headcountFrom(w.desk, T0 + 500);
  const otherMark = await w.phones[0].mark(other, entries);
  assert.notEqual(otherMark!.nullifier, marks[0]!.nullifier);
});

test("fewer than five phones come out as just that", async () => {
  const w = await crowd([30, 30, 30, 30, FAR, FAR, FAR]);
  const h = await counting(w);
  const entries = await entriesOf(w, h);
  w.at(T0 + 430);
  for (const phone of w.phones.slice(0, 4)) assert.deepEqual(await w.server.count(h.headcountId, (await phone.mark(h, entries))!), { ok: true });
  w.at(h.closesAt + 1);
  const { state, count, marks } = await resultOf(w, h);
  assert.deepEqual([state, count, marks], ["closed", null, null]);
});

test("the server refuses marks that are false, late or written in two ways", async () => {
  const w = await crowd(Array(7).fill(30));
  const h = await counting(w);
  const entries = await entriesOf(w, h);
  const mark = (await w.phones[0].mark(h, entries))!;
  const refuses = async (m: typeof mark, reason: string, id = h.headcountId) => assert.deepEqual(await w.server.count(id, m), { ok: false, reason }, reason);
  await refuses(mark, "unknown-headcount", "nonsense");
  await refuses({ ...mark, nullifier: `${BigInt(mark.nullifier) + 1n}` }, "invalid-proof");
  await refuses({ ...mark, nullifier: `${BigInt(mark.nullifier) + FIELD}` }, "invalid-proof"); // the same number to the circuit
  await refuses({ ...mark, nullifier: `0${mark.nullifier}` }, "invalid-proof");
  await refuses({ ...mark, proof: { ...mark.proof, pi_a: ["1", "2", "1"] } }, "invalid-proof");
  // A phone that isn't on the list makes a list of its own.
  const own = await ProverDevice.create(prove);
  walk(own, T0, T0 + 300, 30);
  const batch = await own.closeBatch();
  own.accepted(batch.root, 1);
  const forged = await own.mark(h, [own.entryFor(batch.root), ...entries.slice(1)]);
  await refuses(forged!, "invalid-proof");
  w.at(h.closesAt + 1);
  await refuses(mark, "expired");
});

test("a phone isn't counted from readings its owner keeps back, or from a batch the server didn't list", async () => {
  const w = await crowd(Array(7).fill(30));
  const h = await counting(w);
  const entries = await entriesOf(w, h);
  const [phone] = w.phones;
  assert.equal(phone.canBeCounted(h), true);
  assert.equal(await phone.mark(h, entries.filter((e) => !phone.state.batches.some((b) => phone.entryFor(`${b.tree.root}`) === e))), undefined);
  phone.keepBack(() => true);
  assert.equal(phone.canBeCounted(h), false);
  assert.equal(await phone.mark(h, entries), undefined);
});

test("a phone is counted for being there in the time asked about, not just before it or after it", async () => {
  const phone = await ProverDevice.create(prove);
  for (const [from, to, north] of [[0, 290, 30], [300, 590, FAR], [600, 900, 30]] as const) walk(phone, T0 + from, T0 + to, north);
  phone.accepted((await phone.closeBatch()).root, 1); // one batch, with all of it
  const keys = await createDeviceKeys();
  const during = async (from: number, to: number) => phone.canBeCounted(await headcountFrom({ verifierId: VERIFIER, keys }, T0 + 1000, { tStart: T0 + from, tEnd: T0 + to }));
  assert.deepEqual([await during(300, 599), await during(290, 599), await during(300, 600)], [false, true, true]);
});

test("a phone keeps its secret, and so its number, when its state is restored", async () => {
  const w = await crowd([30]);
  const [phone] = w.phones;
  const keys = await createDeviceKeys();
  assert.equal(new ProverDevice(keys, prove, phone.state).member, phone.member);
  assert.notEqual((await ProverDevice.create(prove)).member, phone.member);
  assert.equal("secret" in (await phone.beCounted(true, T0)), false);
});

test("a claim for a headcount names nothing but the headcount", async () => {
  const w = await crowd(Array(7).fill(30));
  const h = await counting(w);
  const signals = publicSignals(headcountClaim(h, 1n, 2n));
  assert.equal(signals[0], "1");
  assert.equal(signals[1], `${fieldOf(h.headcountId)}`);
  assert.equal(signals[2], "2");
});

// ---------------- the phone's own rules ----------------

test("QueryGuard, on the phone, checks a headcount for itself", async () => {
  const w = await crowd([30]);
  const now = w.server.now();
  const { deviceId } = w.phones[0];
  const guard = new QueryGuard(deviceId);
  const h = await headcountFrom(w.desk, now);
  const ruled = (x: SignedHeadcount = h, phones = 20, at = now) => guard.ruleHeadcount(x, phones, at);
  const ignored = (reason: string) => ({ action: "ignore", reason });

  assert.deepEqual(await ruled(), ignored("no-rules"));
  await guard.learn(w.office.authorizer.publicKey, w.office.registry());
  assert.deepEqual(await ruled(), ignored("not-allowed"));
  guard.consent(VERIFIER, true, now);
  const count = await ruled();
  assert.deepEqual(count, { action: "count", organisation: "Site A", zone: w.office.registry().zones.find((z) => z.zoneId === SITE.zoneId) });

  const signed = (about: Partial<Headcount>) => headcountFrom(w.desk, now, about);
  assert.deepEqual(await ruled({ ...h, verifierId: "nobody" }), ignored("not-approved"));
  assert.deepEqual(await ruled({ ...h, tStart: h.tStart - 60 }), ignored("bad-signature"));
  assert.deepEqual(await ruled(await signed({ purpose: "Payroll" })), ignored("wrong-purpose"));
  assert.deepEqual(await ruled(await signed({ zone: { ...SITE, radiusMetres: 150 } })), ignored("no-zone"));
  assert.deepEqual(await ruled(await signed({ tEnd: T0 + 200 })), ignored("bad-window"));
  assert.deepEqual(await ruled(h, FEWEST_PHONES - 1), ignored("too-few-phones"));
  assert.deepEqual(await ruled(h, 20, h.closesAt + 1), ignored("stale"));
  assert.deepEqual(await ruled(await signed({ closesAt: now + 4000 })), ignored("stale"));
  assert.deepEqual(await ruled(await signed({ issuedAt: now + 301, closesAt: now + 400 })), ignored("stale"), "from a clock far ahead");
  assert.equal((await ruled(await signed({ issuedAt: now + 300, closesAt: now + 400 }))).action, "count");

  // Written down before it is sent; the same headcount can be tried again until it got through.
  assert.ok(count.action === "count");
  guard.recordHeadcount(h, count.organisation, now);
  assert.deepEqual(await ruled(), count);
  guard.done(h.headcountId);
  assert.deepEqual(await ruled(), ignored("repeated"));
  const restored = new QueryGuard(deviceId, guard.state);
  assert.deepEqual(await restored.ruleHeadcount(h, 20, now), ignored("repeated"));
});

test("a phone is counted for one organisation at most as often as it answers it, and that doesn't use up its questions", async () => {
  const w = await crowd([30]);
  await w.office.publish({ policy: { ...w.office.registry().policy, budget: 1 } });
  const now = w.server.now();
  const guard = new QueryGuard(w.phones[0].deviceId);
  await guard.learn(w.office.authorizer.publicKey, w.office.registry());
  guard.consent(VERIFIER, true, now);
  const first = await headcountFrom(w.desk, now);
  guard.recordHeadcount(first, "Site A", now);
  assert.equal((await guard.ruleHeadcount(first, 20, now)).action, "count", "its own second try is no second headcount");
  guard.recordHeadcount(first, "Site A", now);
  assert.equal((await guard.ruleHeadcount(first, 20, now)).action, "count", "nor is a third");
  assert.deepEqual(await guard.ruleHeadcount(await headcountFrom(w.desk, now, { closesAt: now + 70 }), 20, now), { action: "ignore", reason: "over-budget" });
  assert.equal(guard.usage("Site A", now).used, 0);
  assert.equal(guard.placing("Site A"), Number.POSITIVE_INFINITY);
  // Another organisation's headcounts don't count towards this one's limit.
  const elsewhere = new QueryGuard(w.phones[0].deviceId, { ...guard.state, counted: [] });
  elsewhere.recordHeadcount(await headcountFrom(w.desk, now, { closesAt: now + 80 }), "Site B", now);
  assert.equal((await elsewhere.ruleHeadcount(first, 20, now)).action, "count");
});

test("a phone counts a day from when a headcount was asked, as the server does, and then forgets it", async () => {
  const w = await crowd([30]);
  await w.office.publish({ policy: { ...w.office.registry().policy, budget: 1 } });
  const asked = w.server.now();
  const guard = new QueryGuard(w.phones[0].deviceId);
  await guard.learn(w.office.authorizer.publicKey, w.office.registry());
  guard.consent(VERIFIER, true, asked);
  guard.recordHeadcount(await headcountFrom(w.desk, asked), "Site A", asked + 50);
  const later = asked + DAY;
  const next = await headcountFrom(w.desk, later);
  assert.deepEqual(await guard.ruleHeadcount(next, 20, later - 1), { action: "ignore", reason: "over-budget" });
  assert.equal((await guard.ruleHeadcount(next, 20, later)).action, "count");
  guard.recordHeadcount(next, "Site A", later);
  assert.deepEqual(guard.state.counted.map((c) => c.headcountId), [next.headcountId]);
});

// ---------------- the inbox and the log ----------------

test("a phone's inbox brings the open headcounts of the verifiers it allows, and the number the server has for it", async () => {
  const w = await crowd(Array(7).fill(30));
  const h = await counting(w);
  const inbox = async (phone: ProverDevice) => {
    const time = w.server.now();
    const read = await w.server.readInbox({ deviceId: phone.deviceId, time, signature: await phone.inboxSignature(time) });
    assert.ok(read.ok);
    return read;
  };
  const [phone] = w.phones;
  const read = await inbox(phone);
  assert.deepEqual(read.headcounts, [{ ...h, phones: 7 }]);
  assert.equal(read.member, `${phone.member}`);
  await w.server.setConsent(await phone.consent(VERIFIER, "revoke", w.server.now()));
  assert.deepEqual((await inbox(phone)).headcounts, []);
  w.at(h.closesAt + 1);
  assert.deepEqual((await inbox(w.phones[1])).headcounts, []);
});

test("the audit log says that a headcount was asked and what came of it, as its verifier saw it", async () => {
  const w = await crowd(Array(7).fill(FAR));
  const h = await counting(w);
  w.at(h.closesAt + 5);
  const log = (await w.server.audit()).slice(-2).map((e) => ({ type: e.type, time: e.time, ...(JSON.parse(e.details) as Record<string, unknown>) }));
  const { headcountId, verifierId } = h;
  const { entriesRoot } = await resultOf(w, h);
  assert.deepEqual(log, [
    { type: "headcount", time: T0 + 400, headcountId, verifierId, zone: h.zone, purpose: PURPOSE, tStart: h.tStart, tEnd: h.tEnd, phones: 7, entriesRoot },
    { type: "counted", time: h.closesAt, headcountId, verifierId, count: null },
  ]);
  assert.equal((await w.server.auditOf(VERIFIER)).entries[0].type, "counted");
});
