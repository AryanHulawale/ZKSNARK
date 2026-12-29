// How long things are kept, and what a batch counts for that reaches the server late: both
// are for the authorizer's rules to say, and everybody goes by what they say.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { checkAnswer, type Verdict } from "../packages/core/src/check.ts";
import { batchesThatCount } from "../packages/core/src/headcount.ts";
import { assess, CLEAN, isLate, LATE_AFTER, worstOf } from "../packages/core/src/integrity.ts";
import { keepingFor } from "../packages/core/src/keeping.ts";
import { checkLogged } from "../packages/core/src/log.ts";
import { MAX_BATCH_SECONDS } from "../packages/core/src/commitment.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import {
  DEFAULT_POLICY,
  fullPolicy,
  registryMessage,
  registryProblem,
  signRegistry,
  verifyRegistry,
  type About,
  type Policy,
  type Registry,
} from "../packages/core/src/registry.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { resultToJson } from "../packages/core/src/server.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { prove, shutdown, verify } from "../packages/core/src/zk.ts";
import { DAY, EAST, NORTH, SITE, T0 } from "./helpers.ts";
import { asked, insideThenAsked, registeredPhone, sendBatch, walk, world, type World } from "./site.ts";

after(shutdown);

const HOUR = 3600;
const LATE: Partial<Policy> = { acceptLate: true };
const rules = (w: World, change: Partial<Policy>) => w.office.publish({ policy: { ...DEFAULT_POLICY, ...change } });
const asJson = (r: Parameters<typeof resultToJson>[0]): ResultJson => JSON.parse(JSON.stringify(resultToJson(r)));

// ---------------- what the rules say ----------------

const plain: Registry = { version: 3, issuedAt: T0, policy: DEFAULT_POLICY, zones: [], verifiers: [] };
const lines = (r: Registry) => registryMessage(r).split("\n");
const ABOUT: About = { name: "St Mary's Home Care", contact: "privacy@care.example, 022 5550 1234" };

test("an edition that says nothing about it is signed word for word as before these settings", () => {
  assert.deepEqual(lines(plain), ["queryguard/registry/v2", "3", `${T0}`, '[1000,100,10,100,50,"explained"]', "[]", "[]"]);
  assert.deepEqual(lines({ ...plain, logKey: "key" }).slice(6), ["key"]);
});

test("the settings, and who runs this, are signed with the rest, each in a place of its own", () => {
  const policy = (change: Partial<Policy>) => lines({ ...plain, policy: { ...DEFAULT_POLICY, ...change } })[3];
  assert.equal(policy({ keepDays: 60 }), '[1000,100,10,100,50,"explained",60,null,null]');
  assert.equal(policy({ phoneDays: 3 }), '[1000,100,10,100,50,"explained",null,3,null]');
  assert.equal(policy({ acceptLate: false }), '[1000,100,10,100,50,"explained",null,null,false]');
  assert.deepEqual(lines({ ...plain, about: ABOUT }).slice(6), ["", JSON.stringify([ABOUT.name, ABOUT.contact, null])]);
  assert.deepEqual(lines({ ...plain, logKey: "key", about: { ...ABOUT, notice: "a\nb" } }).slice(6), ["key", JSON.stringify([ABOUT.name, ABOUT.contact, "a\nb"])]);
});

test("changing any of it breaks the signature", async () => {
  const authorizer = await createDeviceKeys();
  const signed = await signRegistry(authorizer, { ...plain, policy: { ...DEFAULT_POLICY, keepDays: 60, phoneDays: 2, acceptLate: true }, about: { ...ABOUT, notice: "Paid visits" } });
  assert.equal(await verifyRegistry(authorizer.publicKey, signed), true);
  const changes: Record<string, (r: Registry) => void> = {
    keepDays: (r) => void (r.policy.keepDays = 61),
    "keepDays removed": (r) => void delete r.policy.keepDays,
    phoneDays: (r) => void (r.policy.phoneDays = 3),
    acceptLate: (r) => void (r.policy.acceptLate = false),
    name: (r) => void (r.about!.name = "Somebody else"),
    contact: (r) => void (r.about!.contact = "nobody"),
    notice: (r) => void (r.about!.notice = "Nothing"),
    "notice removed": (r) => void delete r.about!.notice,
    "about removed": (r) => void delete r.about,
  };
  for (const [what, change] of Object.entries(changes)) {
    const changed = structuredClone(signed);
    change(changed);
    assert.equal(registryProblem(changed), undefined, `${what}: still well-formed`);
    assert.equal(await verifyRegistry(authorizer.publicKey, changed), false, what);
  }
});

test("each has its limits, and the problem is told in words", () => {
  const problem = (change: Partial<Policy>) => registryProblem({ ...plain, policy: { ...DEFAULT_POLICY, ...change } });
  for (const fine of [{ keepDays: 7 }, { keepDays: 3650 }, { phoneDays: 1 }, { phoneDays: 7 }, { acceptLate: true }]) assert.equal(problem(fine), undefined);
  for (const keepDays of [6, 3651, 30.5, "60", null]) assert.match(problem({ keepDays } as Partial<Policy>) ?? "", /answers are kept .* from 7 to 3650/);
  for (const phoneDays of [0, 8, 1.5, null]) assert.match(problem({ phoneDays } as Partial<Policy>) ?? "", /phones remember .* from 1 to 7/);
  assert.match(problem({ acceptLate: "yes" } as unknown as Partial<Policy>) ?? "", /arrive late/);

  const about = (a: unknown) => registryProblem({ ...plain, about: a as About });
  assert.equal(about({ ...ABOUT, notice: "First line.\nSecond line." }), undefined);
  assert.match(about({ ...ABOUT, name: " " }) ?? "", /who runs/);
  assert.match(about({ ...ABOUT, contact: "" }) ?? "", /reach/);
  assert.match(about({ ...ABOUT, contact: "x".repeat(201) }) ?? "", /reach/);
  assert.match(about({ ...ABOUT, notice: "x".repeat(1001) }) ?? "", /1,000/);
  assert.match(about({ ...ABOUT, notice: "a\u0007b" }) ?? "", /1,000/);
  assert.match(about(null) ?? "", /malformed/);
});

test("what an edition leaves out means a year on the server, a day on the phone, and nothing late", () => {
  assert.deepEqual(keepingFor(), { phone: DAY, batches: 2 * DAY, answers: 365 * DAY });
  assert.deepEqual(keepingFor({ keepDays: 60, phoneDays: 3 }), { phone: 3 * DAY, batches: 4 * DAY, answers: 60 * DAY });
  const { keepDays, phoneDays, acceptLate } = fullPolicy({ ...DEFAULT_POLICY, phoneDays: 2, keepDays: undefined });
  assert.deepEqual([keepDays, phoneDays, acceptLate], [365, 2, false]);
});

// ---------------- how long the server keeps things ----------------

test("the server keeps answers as long as the rules say, and tells the phone so", async () => {
  const w = await insideThenAsked();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  const data = async () => {
    const time = w.server.now();
    const read = await w.server.phoneData({ deviceId: w.phone.deviceId, time, signature: await w.phone.signed("data", time) });
    assert.ok("batches" in read);
    return { batch: read.batches[0]?.keptUntil, question: read.questions[0]?.keptUntil };
  };
  const ends = w.query.expiresAt;
  assert.deepEqual(await data(), { batch: ends + 365 * DAY, question: ends + 365 * DAY });
  await rules(w, { keepDays: 60 }); // the answer that is there already goes by the new rules too
  assert.deepEqual(await data(), { batch: ends + 60 * DAY, question: ends + 60 * DAY });
  await rules(w, { keepDays: 90 });
  assert.deepEqual(await data(), { batch: ends + 90 * DAY, question: ends + 90 * DAY });

  w.at(ends + 90 * DAY);
  await w.server.audit();
  assert.ok(await w.server.result(w.query.queryId));
  w.at(ends + 90 * DAY + 601);
  await w.server.audit();
  assert.deepEqual([await w.server.result(w.query.queryId), (await w.server.auditOf("site-a-security")).entries.length > 0], [undefined, true], "the log's entry stays");
});

test("a shorter time takes effect with the next edition, not ten minutes later", async () => {
  const w = await insideThenAsked();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  w.at(w.query.expiresAt + 40 * DAY);
  await w.server.audit(); // which has just cleaned up
  await rules(w, { keepDays: 30 });
  await w.server.audit();
  assert.equal(await w.server.result(w.query.queryId), undefined);
});

test("the server keeps batches a day longer than phones remember them", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 60, 30);
  w.at(T0 + 100);
  await sendBatch(w.server, phone);
  await rules(w, { phoneDays: 3 });
  const kept = async (at: number) => {
    w.at(at);
    await w.server.audit();
    return (await w.server.phoneData({ deviceId: phone.deviceId, time: at, signature: await phone.signed("data", at) }) as { batches: unknown[] }).batches.length;
  };
  assert.equal(await kept(T0 + 100 + 4 * DAY), 1);
  assert.equal(await kept(T0 + 100 + 4 * DAY + 601), 0);
});

// ---------------- batches that come late ----------------

// A phone that was at the site for five minutes, and only gets a signal `seconds` later.
async function outOfTouch(seconds: number, policy: Partial<Policy>) {
  const w = await world();
  await rules(w, policy);
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  w.at(T0 + 300 + seconds);
  return { ...w, phone, sent: await sendBatch(w.server, phone) };
}

test("unless the rules allow it, a batch that comes more than ten minutes late is refused", async () => {
  assert.equal((await outOfTouch(LATE_AFTER, {})).sent.ok, true);
  assert.deepEqual((await outOfTouch(LATE_AFTER + 1, {})).sent, { ok: false, reason: "committed-too-late" });
  assert.deepEqual((await outOfTouch(LATE_AFTER + 1, { phoneDays: 7 })).sent, { ok: false, reason: "committed-too-late" });
});

test("if they do, it is taken for as long as phones remember, and its receipt says that it was late", async () => {
  const onTime = await outOfTouch(LATE_AFTER, LATE);
  assert.deepEqual([onTime.sent.ok, "late" in onTime.sent], [true, false]);
  const late = await outOfTouch(LATE_AFTER + 1, LATE);
  assert.ok(late.sent.ok && late.sent.late === true);
  assert.equal((await outOfTouch(DAY, LATE)).sent.ok, true);
  assert.equal((await outOfTouch(DAY + 1, LATE)).sent.ok, false);
  assert.equal((await outOfTouch(3 * DAY, { ...LATE, phoneDays: 3 })).sent.ok, true);
  assert.equal((await outOfTouch(3 * DAY + 1, { ...LATE, phoneDays: 3 })).sent.ok, false);
});

test("a phone that never got the receipt gets the same one again, whatever the rules say by then", async () => {
  const w = await world();
  await rules(w, LATE);
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  const sealed = await phone.closeBatch();
  w.at(T0 + 5 * HOUR);
  const first = await w.server.commit(sealed);
  assert.ok(first.ok && first.late);
  await rules(w, {});
  w.at(T0 + 6 * HOUR);
  assert.deepEqual(await w.server.commit(sealed), first);
});

test("a late batch rates Medium at best, and a bad one is no better for it", () => {
  const counts = { readings: 30, ...CLEAN };
  assert.deepEqual(assess(counts, true), { score: 70, level: "medium", findings: ["late"] });
  assert.deepEqual(assess(counts), { score: 100, level: "high", findings: [] });
  assert.deepEqual(assess({ ...counts, gaps: 5 }, true), { score: 70, level: "medium", findings: ["gaps", "late"] }, "being out of touch isn't held against it twice");
  assert.deepEqual(assess({ ...counts, glides: 1 }, true), { score: 40, level: "low", findings: ["glide", "late"] });
  assert.equal(isLate({ tTo: 1000, receivedAt: 1000 + LATE_AFTER }), false);
  assert.equal(isLate({ tTo: 1000, receivedAt: 1001 + LATE_AFTER }), true);
  assert.deepEqual(worstOf([{ integrity: counts }, { integrity: counts, late: true }]).findings, ["late"]);
});

// The same, asked about once it is back in touch.
async function lateThenAsked() {
  const w = await outOfTouch(5 * HOUR, LATE);
  assert.ok(w.sent.ok);
  w.at(w.server.now() + 60);
  return { ...w, query: await asked(w, w.phone.deviceId) };
}

async function freshFix(w: Awaited<ReturnType<typeof lateThenAsked>>) {
  const t = w.server.now() + 5;
  w.phone.record(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST, t, { accuracy: 8 });
  w.at(t + 1);
  const outcome = await sendBatch(w.server, w.phone);
  assert.ok(outcome.ok && !outcome.late);
  return `${w.phone.state.batches.at(-1)!.tree.root}`;
}

test("an answer from a late batch counts only with a fresh fix, and says that it was late", async () => {
  const w = await lateThenAsked();
  const plan = w.phone.plan(w.query, SITE)!;
  assert.deepEqual([plan.gate, plan.assessment.score, plan.assessment.findings], ["step-up", 70, ["late"]], "the phone knows beforehand");
  const root = plan.parts[0].root;
  const stepUp = await freshFix(w);
  assert.deepEqual(await w.server.respond(await w.phone.respond(w.query, SITE, { stepUp })), { ok: true, state: "proved" });
  const { assurance } = asJson((await w.server.result(w.query.queryId))!);
  assert.deepEqual([assurance?.score, assurance?.level, assurance?.findings, assurance?.late], [70, "medium", ["late"], [root]]);

  const without = await lateThenAsked();
  assert.deepEqual(await without.server.respond(await without.phone.respond(without.query, SITE)), { ok: true, state: "denied" });
});

test("the verifier's own check goes by which batches the server says were late, and only those behind the answer", async () => {
  const w = await lateThenAsked();
  const stepUp = await freshFix(w);
  await w.server.respond(await w.phone.respond(w.query, SITE, { stepUp }));
  const answer = asJson((await w.server.result(w.query.queryId))!);
  const { zones } = w.office.registry();
  const check = (change: (r: ResultJson) => void = () => undefined): Promise<Verdict> => {
    const r = structuredClone(answer);
    change(r);
    return checkAnswer(r, { verifyProof: verify, ownKey: w.desk.keys.publicKey, zones });
  };
  assert.deepEqual(await check(), { valid: true });
  const reasonOf = async (change: (r: ResultJson) => void) => {
    const verdict = await check(change);
    return verdict.valid ? "valid" : verdict.reason;
  };
  assert.match(await reasonOf((r) => void delete r.assurance!.late), /rating doesn't match/);
  assert.match(await reasonOf((r) => void (r.assurance!.late = [])), /rating doesn't match/);
  assert.match(await reasonOf((r) => void r.assurance!.late!.push(stepUp)), /late.*isn't behind/);
  assert.match(await reasonOf((r) => void (r.assurance!.late = "x" as unknown as string[])), /malformed|late/);
});

test("the log shows a server up that calls a batch late that it had in time", async () => {
  const w = await insideThenAsked();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  w.at(w.server.now() + 120);
  const result = asJson((await w.server.result(w.query.queryId))!);
  const logged = structuredClone((await w.server.logged(w.query.queryId))!);
  const key = await w.server.logKey();
  assert.equal((await checkLogged(result, logged, key)).valid, true);
  const slandered = { ...result, assurance: { ...result.assurance!, late: [result.proofs![0].root] } };
  const verdict = await checkLogged(slandered, logged, key);
  assert.match(verdict.valid ? "" : verdict.reason, /called late/);

  const late = await lateThenAsked();
  await late.server.respond(await late.phone.respond(late.query, SITE));
  late.at(late.server.now() + 120);
  const lateResult = asJson((await late.server.result(late.query.queryId))!);
  assert.equal((await checkLogged(lateResult, structuredClone((await late.server.logged(late.query.queryId))!), await late.server.logKey())).valid, true);
});

test("being late doesn't make a batch taint the ones around it", async () => {
  const w = await lateThenAsked(); // its late batch ends at T0 + 300
  walk(w.phone, T0 + 4 * HOUR, T0 + 4 * HOUR + 60, 30, 20);
  assert.equal(w.phone.state.open.length, 7);
  w.at(T0 + 300 + 5 * HOUR + 60);
  await sendBatch(w.server, w.phone);
  const query = await asked(w, w.phone.deviceId, { tStart: T0 + 60, tEnd: T0 + 240 });
  assert.equal(w.phone.plan(query, SITE)?.taintedBy, null);
});

test("a late batch doesn't count in an anonymous headcount, where nobody could ask for a fresh fix", () => {
  const batch = (tFrom: number, receivedAt: number) => ({ tFrom, tTo: tFrom + 60, receivedAt, integrity: { readings: 7, ...CLEAN } });
  const window = { tStart: T0, tEnd: T0 + HOUR };
  const [onTime, late] = [batch(T0, T0 + 100), batch(T0 + 100, T0 + 5 * HOUR)];
  assert.deepEqual(batchesThatCount(window, [onTime, late]), [onTime]);
});

// ---------------- the phone while it is out of touch ----------------

test("a phone can seal the oldest of its readings and keep the rest open", async () => {
  const phone = await ProverDevice.create(prove);
  walk(phone, T0, T0 + 100, 30);
  const sealed = await phone.closeBatch({ until: T0 + 60 });
  assert.deepEqual([sealed.tFrom, sealed.tTo, sealed.integrity.readings], [T0, T0 + 60, 7]);
  assert.deepEqual(phone.state.open.map((r) => r.t), [T0 + 70, T0 + 80, T0 + 90, T0 + 100]);
  assert.equal(phone.state.last?.t, T0 + 60, "the next batch is checked from the last reading sealed");
  const rest = await phone.closeBatch();
  assert.deepEqual([rest.tFrom, rest.tTo, rest.integrity.jumps, rest.integrity.gaps], [T0 + 70, T0 + 100, 0, 0]);
  await assert.rejects(phone.closeBatch({ until: T0 }), RangeError);
});

test("the last three quarters of an hour stay open, so a short time out of touch loses nothing", async () => {
  const phone = await ProverDevice.create(prove);
  for (let t = T0; t <= T0 + 3 * HOUR; t += 10) {
    await phone.makeRoom(t);
    phone.record(SITE.lat, SITE.lon, t);
  }
  const { open, unsent } = phone.state;
  const spans = [...unsent.map((b) => b.tTo - b.tFrom), open.at(-1)!.t - open[0].t];
  assert.ok(spans.every((s) => s <= MAX_BATCH_SECONDS), `${spans}`);
  assert.ok(spans.at(-1)! >= (MAX_BATCH_SECONDS * 3) / 4 - 10, `${spans}`);
  assert.equal(unsent.reduce((n, b) => n + b.samples.length, open.length), 3 * 360 + 1, "none is lost");
});

test("a phone that was off for a while seals all that is old, with what is wrong with its clock", async () => {
  const phone = await ProverDevice.create(prove);
  walk(phone, T0, T0 + 100, 30);
  await phone.makeRoom(T0 + 200);
  assert.deepEqual([phone.state.open.length, phone.state.unsent.length], [11, 0]);
  await phone.makeRoom(T0 + 2 * HOUR, { clockOff: true });
  assert.deepEqual([phone.state.open.length, phone.state.unsent.length, phone.state.unsent[0].integrity.clockOff], [0, 1, true]);
});
