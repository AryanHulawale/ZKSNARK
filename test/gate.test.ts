// The assurance gate on the server, with real proofs: PROCEED, STEP-UP and DENY.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { proofMessage } from "../packages/core/src/protocol.ts";
import type { FixInfo, ProverDevice } from "../packages/core/src/prover.ts";
import { makeSiteCode, SLOT_SECONDS, slotAt, type SiteCode } from "../packages/core/src/siteCode.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { EAST, NORTH, SITE, T0 } from "./helpers.ts";
import { asked, insideThenAsked, registeredPhone, sendBatch, walk, world } from "./site.ts";

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

// Readings inside the zone, as insideThenAsked, but with coarse 80 m fixes: rated MEDIUM.
async function coarseThenAsked() {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20, { accuracy: 80 });
  w.at(T0 + 310);
  assert.equal((await sendBatch(w.server, phone)).ok, true);
  w.at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  return { ...w, phone, query };
}

// One fix at time t, where the phone stands, sealed into a batch of its own and sent a
// second later. Returns the batch's root.
async function oneFix(w: Awaited<ReturnType<typeof world>>, phone: ProverDevice, t: number, fix: FixInfo = { accuracy: 8 }) {
  assert.ok(phone.record(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST, t, fix));
  w.at(t + 1);
  const sealed = await phone.closeBatch();
  assert.equal((await w.server.commit(sealed)).ok, true);
  phone.accepted(sealed.root);
  return sealed.root;
}

test("a proof from a batch rated HIGH proceeds: PROVED, with the rating for the verifier to see", async () => {
  const { server, phone, query } = await insideThenAsked();
  assert.equal(phone.plan(query, SITE)?.gate, "proceed");
  assert.deepEqual(await server.respond(await phone.respond(query, SITE)), { ok: true, state: "proved" });
  const result = (await server.result(query.queryId))!;
  assert.deepEqual(result.assurance, { score: 100, level: "high", findings: [], gate: "proceed", taintedBy: null, stepUp: null, site: null });
  assert.deepEqual([result.evidence?.stepUp, result.evidence?.taintedBy, result.evidence?.site], [null, null, null]);
});

test("a proof from a batch with a jump in it is DENIED, though the proof itself is valid", async () => {
  const w = await world();
  const { server, at } = w;
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 100, 5000); // 5 km north...
  walk(phone, T0 + 110, T0 + 300, 30, 20); // ...and inside the zone ten seconds later
  at(T0 + 310);
  assert.equal((await sendBatch(server, phone)).ok, true);
  at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  assert.equal(phone.plan(query, SITE)?.gate, "deny");
  assert.deepEqual(await server.respond(await phone.respond(query, SITE)), { ok: true, state: "denied" });
  const result = (await server.result(query.queryId))!;
  assert.equal(result.state, "denied");
  assert.deepEqual(result.assurance, { score: 0, level: "low", findings: ["jump"], gate: "deny", taintedBy: null, stepUp: null, site: null });
  assert.equal(result.proofs?.length, 1, "the verifier still sees the valid proof");
  assert.equal(result.evidence?.commitments[0].integrity.jumps, 1);
  assert.deepEqual(await server.pending(phone.deviceId), []);
  assert.deepEqual(await server.respond(await phone.respond(query, SITE)), { ok: false, reason: "not-pending" });
});

test("a proof from a batch rated MEDIUM needs a step-up: without one it is DENIED", async () => {
  const { server, phone, query } = await coarseThenAsked();
  assert.equal(phone.plan(query, SITE)?.gate, "step-up");
  assert.deepEqual(await server.respond(await phone.respond(query, SITE)), { ok: true, state: "denied" });
  assert.deepEqual((await server.result(query.queryId))?.assurance, {
    score: 70,
    level: "medium",
    findings: ["coarse"],
    gate: "step-up",
    taintedBy: null,
    stepUp: null,
    site: null,
  });
});

test("a MEDIUM proof backed by a fresh, clean fix taken after the question is PROVED", async () => {
  const w = await coarseThenAsked();
  const root = await oneFix(w, w.phone, T0 + 405);
  assert.deepEqual(await w.server.respond(await w.phone.respond(w.query, SITE, { stepUp: root })), { ok: true, state: "proved" });
  const result = (await w.server.result(w.query.queryId))!;
  assert.deepEqual(result.assurance?.stepUp, { root, tFrom: T0 + 405, tTo: T0 + 405, level: "high" });
  assert.equal(result.evidence?.stepUp?.root, root);
  assert.equal(result.evidence?.stepUp?.integrity.readings, 1);
});

test("a step-up fails if the fresh fix is coarse, recorded before the question, or committed before it", async () => {
  const coarse = await coarseThenAsked();
  const coarseRoot = await oneFix(coarse, coarse.phone, T0 + 405, { accuracy: 80 });
  assert.deepEqual(await coarse.server.respond(await coarse.phone.respond(coarse.query, SITE, { stepUp: coarseRoot })), { ok: true, state: "denied" });
  assert.equal((await coarse.server.result(coarse.query.queryId))?.assurance?.stepUp?.level, "medium");

  // Recorded at T0 + 350, before the question at T0 + 400, though sealed after it.
  const early = await world();
  const phone = await registeredPhone(early.server);
  walk(phone, T0, T0 + 300, 30, 20, { accuracy: 80 });
  early.at(T0 + 310);
  await sendBatch(early.server, phone);
  phone.record(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST, T0 + 350, { accuracy: 8 });
  early.at(T0 + 400);
  const query = await asked(early, phone.deviceId);
  early.at(T0 + 401);
  const sealed = await phone.closeBatch();
  assert.equal((await early.server.commit(sealed)).ok, true);
  phone.accepted(sealed.root);
  assert.deepEqual(await early.server.respond(await phone.respond(query, SITE, { stepUp: sealed.root })), { ok: true, state: "denied" });
  assert.deepEqual((await early.server.result(query.queryId))?.assurance?.stepUp, { root: sealed.root, tFrom: T0 + 350, tTo: T0 + 350, level: "high" });

  // Stamped after the question, but committed before it was asked: not fresh evidence.
  const ahead = await world();
  const clockAhead = await registeredPhone(ahead.server);
  walk(clockAhead, T0, T0 + 300, 30, 20, { accuracy: 80 });
  ahead.at(T0 + 310);
  await sendBatch(ahead.server, clockAhead);
  clockAhead.record(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST, T0 + 420, { accuracy: 8 });
  ahead.at(T0 + 390); // the phone's clock runs 30 s ahead: allowed
  const stamped = await clockAhead.closeBatch();
  assert.equal((await ahead.server.commit(stamped)).ok, true);
  clockAhead.accepted(stamped.root);
  ahead.at(T0 + 400);
  const later = await asked(ahead, clockAhead.deviceId);
  assert.deepEqual(await ahead.server.respond(await clockAhead.respond(later, SITE, { stepUp: stamped.root })), { ok: true, state: "denied" });
  assert.equal((await ahead.server.result(later.queryId))?.assurance?.stepUp, null);
});

test("a step-up naming a batch the server doesn't have counts as no step-up", async () => {
  const w = await coarseThenAsked();
  assert.deepEqual(await w.server.respond(await w.phone.respond(w.query, SITE, { stepUp: "12345" })), { ok: true, state: "denied" });
  assert.equal((await w.server.result(w.query.queryId))?.assurance?.stepUp, null);
});

test("a LOW batch soon after denies a HIGH proof: one suspicious batch taints the evidence around it", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  w.at(T0 + 310);
  await sendBatch(w.server, phone);
  phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 320); // 5 km in 20 s
  w.at(T0 + 330);
  const jump = await phone.closeBatch();
  assert.equal((await w.server.commit(jump)).ok, true);
  phone.accepted(jump.root);
  w.at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  assert.deepEqual(phone.plan(query, SITE)?.taintedBy, { tFrom: T0 + 320, tTo: T0 + 320 });
  assert.deepEqual(await w.server.respond(await phone.respond(query, SITE)), { ok: true, state: "denied" });
  const result = (await w.server.result(query.queryId))!;
  assert.deepEqual(result.assurance, {
    score: 100,
    level: "high",
    findings: [],
    gate: "proceed",
    taintedBy: { root: jump.root, tFrom: T0 + 320, tTo: T0 + 320, level: "low" },
    stepUp: null,
    site: null,
  });
  assert.equal(result.evidence?.taintedBy?.root, jump.root);
});

test("only a batch rated LOW taints: a MEDIUM one nearby leaves a HIGH proof PROVED", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  w.at(T0 + 310);
  await sendBatch(w.server, phone);
  await oneFix(w, phone, T0 + 320, { accuracy: 80 }); // one coarse fix: MEDIUM
  w.at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  assert.deepEqual(await w.server.respond(await phone.respond(query, SITE)), { ok: true, state: "proved" });
  assert.equal((await w.server.result(query.queryId))?.assurance?.taintedBy, null);
});

test("a LOW batch taints evidence up to an hour after it, and no further", async () => {
  // The proof uses T0+60 to T0+240. A fix claiming half a metre's accuracy rates LOW.
  for (const [lowAt, state] of [[T0 + 240 + 3600, "denied"], [T0 + 240 + 3601, "proved"]] as const) {
    const w = await world();
    const phone = await registeredPhone(w.server);
    walk(phone, T0, T0 + 300, 30, 20);
    w.at(T0 + 310);
    await sendBatch(w.server, phone);
    await oneFix(w, phone, lowAt, { accuracy: 0.5 });
    w.at(lowAt + 10);
    const query = await asked(w, phone.deviceId);
    assert.deepEqual(await w.server.respond(await phone.respond(query, SITE)), { ok: true, state }, `LOW fix at T0 + ${lowAt - T0}`);
  }
});

test("a LOW batch taints evidence up to an hour before it, and no further", async () => {
  for (const [lowAt, state] of [[T0 + 60 - 3600, "denied"], [T0 + 60 - 3601, "proved"]] as const) {
    const w = await world();
    const phone = await registeredPhone(w.server);
    await oneFix(w, phone, lowAt, { accuracy: 0.5 });
    walk(phone, T0, T0 + 300, 30, 20); // a gap since the LOW fix, but still rated HIGH
    w.at(T0 + 310);
    assert.equal((await sendBatch(w.server, phone)).ok, true);
    w.at(T0 + 400);
    const query = await asked(w, phone.deviceId);
    assert.equal(phone.plan(query, SITE)?.assessment.level, "high");
    assert.deepEqual(await w.server.respond(await phone.respond(query, SITE)), { ok: true, state }, `LOW fix at T0 - ${T0 - lowAt}`);
  }
});

// ---------------- several proofs ----------------

test("an answer about staying is judged by the worst of its batches, and tainted if any part of it is", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  for (const [from, accuracy] of [[T0, 8], [T0 + 60, 80], [T0 + 120, 8]] as const) {
    walk(phone, from, from + 50, 30, 20, { accuracy });
    w.at(from + 55);
    assert.equal((await sendBatch(w.server, phone)).ok, true);
  }
  w.at(T0 + 400);
  const good = await asked(w, phone.deviceId, { tStart: T0 + 120, tEnd: T0 + 179 });
  const stayed = await asked(w, phone.deviceId, { tStart: T0, tEnd: T0 + 179, parts: 3 });
  assert.deepEqual(await w.server.respond(await phone.respond(good, SITE)), { ok: true, state: "proved" });
  assert.deepEqual(await w.server.respond(await phone.respond(stayed, SITE)), { ok: true, state: "denied" });
  const { assurance, evidence } = (await w.server.result(stayed.queryId))!;
  assert.deepEqual([assurance?.level, assurance?.findings, assurance?.gate, evidence?.commitments.length], ["medium", ["coarse"], "step-up", 3]);
  // A LOW batch an hour after the last part, and more than an hour after the first two.
  await oneFix(w, phone, T0 + 170 + 3600, { accuracy: 0.5 });
  const again = await asked(w, phone.deviceId, { tStart: T0, tEnd: T0 + 179, parts: 3 });
  assert.deepEqual(await w.server.respond(await phone.respond(again, SITE)), { ok: true, state: "denied" });
  assert.equal((await w.server.result(again.queryId))?.assurance?.taintedBy?.level, "low");
});

// ---------------- site codes ----------------

// The site's zone has a site key. The phone spends T0 to T0 + 100 inside it; `scan` seals
// one more fix at time t, with a code from the site's screen, and sends it at `arrives`.
async function withSiteKey(keys?: DeviceKeys) {
  const w = await world();
  const site = await createDeviceKeys();
  const zone = { ...SITE, siteKey: site.publicKey };
  await w.office.publish({ zones: [zone] });
  const phone = await registeredPhone(w.server, keys);
  walk(phone, T0, T0 + 100, 30, 20);
  w.at(T0 + 105);
  assert.equal((await sendBatch(w.server, phone)).ok, true);
  const scan = async (t: number, { arrives = t + 1, code }: { arrives?: number; code?: SiteCode } = {}) => {
    phone.record(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST, t, { accuracy: 8 });
    const sealed = await phone.closeBatch({ code: code ?? (await makeSiteCode(site, zone.zoneId, t)) });
    w.at(arrives);
    const outcome = await w.server.commit(sealed);
    assert.ok(outcome.ok);
    phone.accepted(sealed.root, outcome.seq);
    return sealed;
  };
  const answer = async () => {
    w.at(Math.max(w.server.now(), T0 + 400));
    const query = await asked(w, phone.deviceId, { tStart: T0, tEnd: T0 + 300 });
    const response = await phone.respond(query, zone);
    const outcome = await w.server.respond(response);
    const result = (await w.server.result(query.queryId))!;
    return { outcome, response, assurance: result.assurance, site: result.evidence?.site };
  };
  return { ...w, site, zone, phone, scan, answer };
}

test("inside a zone with a site key, a proof counts only with a code scanned there", async () => {
  const w = await withSiteKey();
  const without = await w.answer();
  assert.deepEqual(without.outcome, { ok: true, state: "denied" });
  assert.deepEqual([without.assurance?.level, without.assurance?.gate, without.assurance?.site, without.site], ["high", "proceed", "missing", null]);
  const sealed = await w.scan(T0 + 120);
  const { outcome, assurance, response, site } = await w.answer();
  assert.deepEqual([outcome, assurance?.site], [{ ok: true, state: "proved" }, "seen"]);
  assert.ok(response.kind === "proof");
  assert.deepEqual(site, { code: response.site, commitment: sealed });
  assert.equal(site?.code.slot, slotAt(T0 + 120));
});

test("a code that reaches the server late, or was made by another key, is as good as none", async () => {
  const late = await withSiteKey();
  const made = slotAt(T0 + 120) * SLOT_SECONDS;
  await late.scan(T0 + 120, { arrives: made + 181 });
  assert.deepEqual([(await late.answer()).assurance?.site, (await late.server.audit()).length > 0], ["missing", true]);
  const justInTime = await withSiteKey();
  await justInTime.scan(T0 + 120, { arrives: made + 180 });
  assert.equal((await justInTime.answer()).assurance?.site, "seen");
  const forged = await withSiteKey();
  await forged.scan(T0 + 120, { code: await makeSiteCode(await createDeviceKeys(), SITE.zoneId, T0 + 120) });
  assert.equal((await forged.answer()).assurance?.site, "missing");
});

test("a code that came after the question doesn't count for it, whoever puts it in the answer", async () => {
  const keys = await createDeviceKeys();
  const w = await withSiteKey(keys);
  w.at(T0 + 121);
  const query = await asked(w, w.phone.deviceId, { tStart: T0, tEnd: T0 + 120 });
  await w.scan(T0 + 120, { arrives: T0 + 125 });
  const answer = await w.phone.respond(query, w.zone);
  assert.ok(answer.kind === "proof" && answer.site === undefined, "an honest phone leaves it out");
  const later = await w.answer();
  assert.ok(later.assurance?.site === "seen" && later.response.kind === "proof");
  const { signature: _, ...forged } = { ...answer, site: later.response.site };
  assert.deepEqual(await w.server.respond({ ...forged, signature: await keys.sign(proofMessage(forged)) }), { ok: true, state: "denied" });
  assert.equal((await w.server.result(query.queryId))?.assurance?.site, "missing");
});

test("a phone needs no code to prove it wasn't at the site", async () => {
  const w = await withSiteKey();
  walk(w.phone, T0 + 110, T0 + 200, 400);
  w.at(T0 + 205);
  await sendBatch(w.server, w.phone);
  w.at(T0 + 400);
  const query = await asked(w, w.phone.deviceId, { side: "outside" });
  assert.deepEqual(await w.server.respond(await w.phone.respond(query, w.zone)), { ok: true, state: "proved" });
  assert.equal((await w.server.result(query.queryId))?.assurance?.site, null);
});
