// What a phone's owner can get from the server about their phone: all of it, and to have
// it erased.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { verifyAudit } from "../packages/core/src/audit.ts";
import { checkAnswer } from "../packages/core/src/check.ts";
import { checkLogged, OWN_ENTRIES } from "../packages/core/src/log.ts";
import type { OwnRequest } from "../packages/core/src/protocol.ts";
import type { ProverDevice } from "../packages/core/src/prover.ts";
import { resultToJson, type SignedRequest } from "../packages/core/src/server.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { shutdown, verify } from "../packages/core/src/zk.ts";
import { DAY, questionFrom, SITE, T0 } from "./helpers.ts";
import { asked, BANDRA, insideThenAsked, registeredPhone, sendBatch, VERIFIER, walk, world, type World } from "./site.ts";

after(shutdown);

const YEAR = 365 * DAY;
const request = async (phone: ProverDevice, what: OwnRequest, time: number): Promise<SignedRequest> => ({
  deviceId: phone.deviceId,
  time,
  signature: await phone.signed(what, time),
});
const resultOf = async (w: World, queryId: string): Promise<ResultJson> => JSON.parse(JSON.stringify(resultToJson((await w.server.result(queryId))!)));

test("a phone reads everything the server has about it, and until when", async () => {
  const w = await insideThenAsked();
  const { phone, query } = w;
  await w.server.setMember(await phone.beCounted(true, w.server.now()));
  await w.server.respond(await phone.respond(query, SITE));
  walk(phone, T0 + 310, T0 + 390, 30);
  await sendBatch(w.server, phone);
  w.at(T0);
  await registeredPhone(w.server); // another phone, which shouldn't show
  w.at(T0 + 400);

  const data = await w.server.phoneData(await request(phone, "data", T0 + 400));
  assert.ok("batches" in data);
  assert.deepEqual([data.deviceId, data.publicKey, data.takenAt], [phone.deviceId, phone.publicKey, T0 + 400]);
  assert.deepEqual(data.permissions, [{ verifierId: VERIFIER, granted: true, time: T0 }]);
  assert.match(data.member!, /^\d+$/);
  assert.deepEqual(
    data.batches.map((b) => [b.tFrom, b.tTo, b.receivedAt, b.keptUntil]),
    [
      [T0 + 310, T0 + 390, T0 + 400, T0 + 400 + 2 * DAY],
      [T0, T0 + 300, T0 + 310, query.expiresAt + YEAR],
    ],
    "the one an answer rests on is kept as long as the answer",
  );
  assert.equal(data.questions.length, 1);
  const { keptUntil, ...question } = data.questions[0];
  assert.deepEqual([JSON.parse(JSON.stringify(question)), keptUntil], [await resultOf(w, query.queryId), query.expiresAt + YEAR]);
  assert.deepEqual(data.log.map((e) => e.type), ["answer", "question", "consent"]);
  assert.ok(data.log.every((e) => e.phone?.deviceId === phone.deviceId));
});

test("a question that just ran out has ended by the time its phone reads about it", async () => {
  for (const what of ["log", "data"] as const) {
    const w = await insideThenAsked();
    const at = w.query.expiresAt + 5;
    w.at(at);
    const signed = await request(w.phone, what, at);
    const read = what === "log" ? await w.server.phoneLog(signed) : await w.server.phoneData(signed);
    assert.ok(!("reason" in read), what);
    const [last] = "entries" in read ? read.entries : read.log;
    assert.deepEqual([last.type, last.time], ["answer", w.query.expiresAt], what);
  }
});

test("a phone reads the latest 200 entries about it, and all of them with its data", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  for (let i = 1; i <= 204; i++) {
    w.at(T0 + i);
    assert.deepEqual(await w.server.setConsent(await phone.consent(VERIFIER, i % 2 ? "revoke" : "grant", T0 + i)), { ok: true });
  }
  const log = await w.server.phoneLog(await request(phone, "log", T0 + 204));
  assert.ok("entries" in log);
  assert.deepEqual([log.entries.length, log.entries[0].time], [OWN_ENTRIES, T0 + 204]);
  const data = await w.server.phoneData(await request(phone, "data", T0 + 204));
  assert.equal("log" in data && data.log.length, 205);
});

test("only the phone itself gets them, with a signature just made for that", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  const other = await registeredPhone(w.server);
  const ways = {
    log: (r: SignedRequest) => w.server.phoneLog(r),
    data: (r: SignedRequest) => w.server.phoneData(r),
    erase: (r: SignedRequest) => w.server.erase(r),
  };
  for (const [what, ask] of Object.entries(ways) as [OwnRequest, (r: SignedRequest) => Promise<object>][]) {
    const good = await request(phone, what, T0);
    const reason = async (r: SignedRequest) => ((await ask(r)) as { reason?: string }).reason;
    for (const wrong of (["log", "data", "erase"] as const).filter((w) => w !== what)) {
      assert.equal(await reason(await request(phone, wrong, T0)), "bad-signature", `${wrong} for ${what}`);
    }
    assert.equal(await reason({ ...good, signature: (await request(other, what, T0)).signature }), "bad-signature");
    assert.equal(await reason({ ...good, time: T0 + 1 }), "bad-signature");
    assert.equal(await reason(await request(phone, what, T0 - 61)), "stale-request");
    assert.equal(await reason({ ...good, deviceId: "nobody" }), "unknown-device");
    assert.equal(await reason(good), undefined, what);
  }
});

test("erasing a phone ends it for good, and leaves the answers others have as good as they were", async () => {
  const w = await insideThenAsked();
  const { phone, query } = w;
  await w.server.setMember(await phone.beCounted(true, w.server.now()));
  await w.server.respond(await phone.respond(query, SITE));
  const waiting = await asked(w, phone.deviceId, { zone: BANDRA });
  walk(phone, T0 + 310, T0 + 390, 30);
  await sendBatch(w.server, phone);

  w.at(T0 + 420);
  const erase = await request(phone, "erase", T0 + 420);
  const kept = { ok: true, permissions: 1, batches: 1, answers: 2, until: waiting.expiresAt + YEAR };
  assert.deepEqual(await w.server.erase(erase), kept);

  assert.deepEqual((await w.server.phonesFor(VERIFIER)).devices, []);
  assert.deepEqual(await w.server.ask(await questionFrom(w.desk, phone.deviceId, T0 + 420)), { ok: false, reason: "not-allowed" });
  assert.deepEqual(await w.server.pending(phone.deviceId), []);
  assert.equal((await resultOf(w, waiting.queryId)).state, "no-proof");

  w.at(T0 + 480);
  const result = await resultOf(w, query.queryId);
  const rules = w.office.registry();
  assert.deepEqual(await checkAnswer(result, { verifyProof: verify, ownKey: w.desk.keys.publicKey, zones: rules.zones }), { valid: true });
  const logged = await w.server.logged(query.queryId);
  assert.equal((await checkLogged(result, logged!, rules.logKey)).valid, true, "even where the log says nothing of the phone any more");
  assert.equal((await verifyAudit(await w.server.audit())).ok, true);

  // Nothing it signed before, or signs now, brings it back.
  assert.equal(await w.server.registerDevice(phone.publicKey), undefined);
  assert.deepEqual(await w.server.setConsent(await phone.consent(VERIFIER, "grant", T0 + 480)), { ok: false, reason: "unknown-device" });
  walk(phone, T0 + 400, T0 + 470, 30);
  assert.deepEqual(await sendBatch(w.server, phone), { ok: false, reason: "unknown-device" });
  for (const what of ["log", "data"] as const) {
    const again = await request(phone, what, T0 + 480);
    assert.deepEqual(what === "log" ? await w.server.phoneLog(again) : await w.server.phoneData(again), { ok: false, reason: "unknown-device" });
  }
  assert.deepEqual(await w.server.erase(await request(phone, "erase", T0 + 480)), { ...kept, permissions: 0, batches: 0 }, "a phone that never heard back can ask again");
});
