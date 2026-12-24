// The commit and question/answer protocol, end to end, with real keys and real proofs.
// "Rogue" tests build a dishonest phone from the same building blocks and try to cheat.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Groth16Proof } from "snarkjs";
import { bareShape, encodePoint, shapeWith } from "../packages/core/src/geo.ts";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { makeBatch, signCommitment, commitmentMessage, type Batch, type Reading, type SignedCommitment } from "../packages/core/src/commitment.ts";
import { circuitInput, type Claim } from "../packages/core/src/circuit.ts";
import { merkleProof } from "../packages/core/src/merkle.ts";
import { prove, shutdown } from "../packages/core/src/zk.ts";
import { declineMessage, partsOf, proofMessage, refuseMessage, type Query, type ProofResponse, type RootProof } from "../packages/core/src/protocol.ts";
import type { Server } from "../packages/core/src/server.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import { DEFAULT_POLICY, type RegisteredZone } from "../packages/core/src/registry.ts";
import { CLEAN } from "../packages/core/src/integrity.ts";
import { signConsent } from "../packages/core/src/consent.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { EAST, NORTH, SITE, T0 } from "./helpers.ts";
import { asked, BANDRA, COLABA, insideThenAsked, registeredPhone, sendBatch, VERIFIER, walk, world } from "./site.ts";

const no = (reason: string) => ({ ok: false, reason });

// ---- rogue-phone helpers ----

function readings(from: number, to: number, north: number): Reading[] {
  const out: Reading[] = [];
  for (let t = from; t <= to; t += 10) out.push({ ...encodePoint(SITE.lat + north * NORTH, SITE.lon), t });
  return out;
}

async function rogue(server: Server): Promise<DeviceKeys> {
  const keys = await createDeviceKeys();
  await server.registerDevice(keys.publicKey);
  assert.deepEqual(await server.setConsent(await signConsent(keys, VERIFIER, "grant", T0)), { ok: true });
  return keys;
}

// A valid proof from one of the batch's readings, of whatever this phone claims with it.
async function proofFor(batch: Batch, index: number, query: Query, claim: Partial<Claim> = {}): Promise<RootProof> {
  const { root } = batch.tree;
  const { proof } = await prove(circuitInput({ root, nonce: query.nonce, inside: true, area: SITE, window: query, ...claim }, batch.samples[index], merkleProof(batch.tree, index)));
  return { root: root.toString(), proof };
}

async function signedProof(keys: DeviceKeys, queryId: string, proofs: RootProof[], zoneId = SITE.zoneId): Promise<ProofResponse> {
  const answer = { kind: "proof" as const, queryId, zoneId, proofs };
  return { ...answer, signature: await keys.sign(proofMessage(answer)) };
}

// The parts of a hand-made commitment that don't matter: nothing wrong with its readings, and no site code.
const plain = (readings: number) => ({ integrity: { readings, ...CLEAN }, witness: "none" });

// A rogue phone's batch, sent at T0 + 310, and the time moved on to T0 + 400.
async function sealed(w: Awaited<ReturnType<typeof world>>, keys: DeviceKeys, batch: Batch) {
  w.at(T0 + 310);
  assert.equal((await w.server.commit(await signCommitment(keys, batch))).ok, true);
  w.at(T0 + 400);
}

// Well-formed but meaningless: for checks that must happen before any proof is verified.
const DUMMY_PROOF: Groth16Proof = {
  pi_a: ["1", "2", "1"],
  pi_b: [["1", "2"], ["3", "4"], ["1", "0"]],
  pi_c: ["1", "2", "1"],
  protocol: "groth16",
  curve: "bn128",
};

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

// ---------------- registering ----------------

test("registering a phone gives the id the phone derives itself, and junk keys are refused", async () => {
  const { server } = await world();
  const phone = await ProverDevice.create(prove);
  assert.equal(await server.registerDevice(phone.publicKey), phone.deviceId);
  await assert.rejects(server.registerDevice("not-a-key"), /public key/);
});

// ---------------- committing batches ----------------

test("a fresh, signed batch from a registered phone is accepted", async () => {
  const { server, at } = await world();
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 300, 30);
  at(T0 + 310);
  assert.equal((await sendBatch(server, phone)).ok, true);
});

test("a batch from an unregistered phone is rejected", async () => {
  const { server, at } = await world();
  const phone = await ProverDevice.create(prove);
  walk(phone, T0, T0 + 300, 30);
  at(T0 + 310);
  assert.deepEqual(await sendBatch(server, phone), { ok: false, reason: "unknown-device" });
});

test("a batch whose root was changed after signing is rejected", async () => {
  const { server, at } = await world();
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 300, 30);
  at(T0 + 310);
  const c = await phone.closeBatch();
  assert.deepEqual(await server.commit({ ...c, root: "12345" }), { ok: false, reason: "bad-signature" });
});

test("a batch with a backwards or fractional time span is rejected", async () => {
  const { server, at } = await world();
  const keys = await rogue(server);
  at(T0 + 310);
  for (const [tFrom, tTo] of [[T0 + 300, T0], [T0, T0 + 300.5]]) {
    const c = { deviceId: keys.deviceId, root: "1", tFrom, tTo, ...plain(1) };
    const signed = { ...c, signature: await keys.sign(commitmentMessage(c)) };
    assert.deepEqual(await server.commit(signed), { ok: false, reason: "bad-span" });
  }
});

test("a second batch covering the same minutes is rejected, so a phone can't keep two histories", async () => {
  // An honest phone never builds such a batch (see prover.test.ts), so a rogue one does.
  const { server, at } = await world();
  const keys = await rogue(server);
  at(T0 + 310);
  assert.equal((await server.commit(await signCommitment(keys, await makeBatch(readings(T0, T0 + 300, 30))))).ok, true);
  at(T0 + 410);
  const second = await makeBatch(readings(T0 + 200, T0 + 400, 500));
  assert.deepEqual(await server.commit(await signCommitment(keys, second)), { ok: false, reason: "overlaps-earlier-batch" });
});

test("the same batch root can't be committed a second time under a later span", async () => {
  const { server, at } = await world();
  const keys = await rogue(server);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  at(T0 + 310);
  assert.equal((await server.commit(await signCommitment(keys, batch))).ok, true);
  const again = { deviceId: keys.deviceId, root: batch.tree.root.toString(), tFrom: T0 + 400, tTo: T0 + 500, integrity: batch.integrity, witness: batch.witness };
  at(T0 + 510);
  const signed = { ...again, signature: await keys.sign(commitmentMessage(again)) };
  assert.deepEqual(await server.commit(signed), { ok: false, reason: "duplicate-root" });
});

test("a batch sent again because the answer got lost gets the same answer, however late", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  w.at(T0 + 310);
  const answer = await w.server.commit(await phone.closeBatch()); // the phone never hears it
  assert.ok(answer.ok);
  w.at(T0 + 5000);
  const [again] = await phone.pendingCommitments();
  assert.deepEqual(await w.server.commit(again), answer);
});

test("a batch sent again with better counts is still refused", async () => {
  const { server, at } = await world();
  const keys = await rogue(server);
  const batch = await makeBatch([...readings(T0, T0 + 150, 30), ...readings(T0 + 160, T0 + 300, 5000)]); // a jump
  assert.equal(batch.integrity.jumps, 1);
  at(T0 + 310);
  assert.equal((await server.commit(await signCommitment(keys, batch))).ok, true);
  const cleaned = await signCommitment(keys, { ...batch, integrity: { ...batch.integrity, jumps: 0 } });
  assert.deepEqual(await server.commit(cleaned), { ok: false, reason: "overlaps-earlier-batch" });
});

test("a batch whose integrity counts are malformed or missing is rejected, not stored", async () => {
  const { server, at } = await world();
  const keys = await rogue(server);
  at(T0 + 310);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  const sign = async (integrity: unknown) => {
    const c = { deviceId: keys.deviceId, root: batch.tree.root.toString(), tFrom: T0, tTo: T0 + 300, integrity, witness: batch.witness } as SignedCommitment;
    return { ...c, signature: await keys.sign(commitmentMessage(c)) };
  };
  for (const integrity of [{ ...batch.integrity, readings: 0 }, { ...batch.integrity, jumps: 99 }]) {
    assert.deepEqual(await server.commit(await sign(integrity)), { ok: false, reason: "bad-integrity" });
  }
  const { integrity: _, ...missing } = await signCommitment(keys, batch);
  assert.deepEqual(await server.commit(missing as SignedCommitment), { ok: false, reason: "bad-integrity" });
  assert.equal((await server.commit(await signCommitment(keys, batch))).ok, true); // nothing was stored
});

test("a batch sent long after its last reading is rejected, so history can't be written later", async () => {
  const { server, at } = await world();
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 300, 30);
  at(T0 + 300 + 3600);
  assert.deepEqual(await sendBatch(server, phone), { ok: false, reason: "committed-too-late" });
});

test("a batch reaching back further than the allowed span is rejected", async () => {
  const { server, at } = await world();
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 7200, 30); // two hours in one batch
  at(T0 + 7210);
  assert.deepEqual(await sendBatch(server, phone), { ok: false, reason: "span-too-long" });
});

test("a batch with readings from the future is rejected", async () => {
  const { server, at } = await world();
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 300, 30);
  at(T0 + 100);
  assert.deepEqual(await sendBatch(server, phone), { ok: false, reason: "from-the-future" });
});

// ---------------- asking ----------------

test("batches and questions are numbered in one order, and the phone is told both numbers", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 100, 30, 20);
  w.at(T0 + 110);
  const before = await w.server.commit(await phone.closeBatch());
  w.at(T0 + 120);
  await asked(w, phone.deviceId);
  walk(phone, T0 + 130, T0 + 200, 30, 20);
  w.at(T0 + 210);
  const after = await w.server.commit(await phone.closeBatch());
  const [question] = await w.server.pending(phone.deviceId);
  assert.ok(before.ok && after.ok && question.seq !== undefined);
  assert.ok(before.seq < question.seq && question.seq < after.seq, `${before.seq} < ${question.seq} < ${after.seq}`);
});

// ---------------- answering ----------------

test("a phone inside the zone proves it and the verifier sees PROVED", async () => {
  const { server, phone, query } = await insideThenAsked();
  const inbox = await server.pending(phone.deviceId);
  assert.deepEqual(inbox.map((q) => q.queryId), [query.queryId]);
  const response = await phone.respond(inbox[0], SITE);
  assert.equal(response.kind, "proof");
  assert.deepEqual(await server.respond(response), { ok: true, state: "proved" });
  assert.equal((await server.result(query.queryId))?.state, "proved");
  assert.deepEqual(await server.pending(phone.deviceId), []);
});

test("a phone that stayed outside the zone declines and the verifier sees NO PROOF", async () => {
  const w = await world();
  const { server, at } = w;
  const phone = await registeredPhone(server);
  walk(phone, T0, T0 + 300, 400); // 400 m north: outside the 100 m zone
  at(T0 + 310);
  assert.equal((await sendBatch(server, phone)).ok, true);
  at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  const response = await phone.respond(query, SITE);
  assert.equal(response.kind, "decline");
  assert.deepEqual(await server.respond(response), { ok: true, state: "no-proof" });
  assert.equal((await server.result(query.queryId))?.state, "no-proof");
});

test("an answer is accepted only once, even when sent twice at the same moment", async () => {
  const { server, phone, query } = await insideThenAsked();
  const response = await phone.respond(query, SITE);
  const both = await Promise.all([server.respond(response), server.respond(response)]);
  assert.deepEqual(both.map((o) => o.ok).sort(), [false, true]);
  assert.deepEqual(await server.respond(response), { ok: false, reason: "not-pending" });
});

test("a proof made for one question is rejected for another question", async () => {
  const w = await world();
  const keys = await rogue(w.server);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  await sealed(w, keys, batch);
  const first = await asked(w, keys.deviceId);
  const second = await asked(w, keys.deviceId); // same zone and window, new nonce
  const reused = await signedProof(keys, second.queryId, [await proofFor(batch, 10, first)]);
  assert.deepEqual(await w.server.respond(reused), no("invalid-proof"));
});

test("a proof built from another phone's batch is rejected", async () => {
  const w = await world();
  const { server, at } = w;
  const onSite = await rogue(server);
  const offSite = await rogue(server);
  const onSiteBatch = await makeBatch(readings(T0, T0 + 300, 30));
  const offSiteBatch = await makeBatch(readings(T0, T0 + 300, 5000));
  at(T0 + 310);
  assert.equal((await server.commit(await signCommitment(onSite, onSiteBatch))).ok, true);
  assert.equal((await server.commit(await signCommitment(offSite, offSiteBatch))).ok, true);
  at(T0 + 400);
  const query = await asked(w, offSite.deviceId);
  // the on-site phone makes the proof; the off-site phone hands it in as its own
  const lent = await proofFor(onSiteBatch, 10, query);
  assert.deepEqual(await server.respond(await signedProof(offSite, query.queryId, [lent])), { ...no("unknown-commitment"), root: lent.root });
});

test("a batch committed after the question was asked can't answer it", async () => {
  const w = await world();
  const { server, at } = w;
  const keys = await rogue(server);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  at(T0 + 400);
  const query = await asked(w, keys.deviceId);
  at(T0 + 410); // still inside the commit delay, so the batch itself is accepted...
  assert.equal((await server.commit(await signCommitment(keys, batch))).ok, true);
  // ...but it was sent after the question, so it can't be used to answer it
  const response = await signedProof(keys, query.queryId, [await proofFor(batch, 10, query)]);
  assert.deepEqual(await server.respond(response), no("committed-after-query"));
});

test("a hidden reading stamped outside its batch's signed span can't be used", async () => {
  const w = await world();
  const { server, at } = w;
  const keys = await rogue(server);
  // Five minutes outside the zone, plus one fake reading "inside" at T0+1000, a time that
  // hasn't happened yet when the batch is sent. The phone signs a span that hides it.
  const hidden: Reading = { ...encodePoint(SITE.lat + 30 * NORTH, SITE.lon), t: T0 + 1000 };
  const batch = await makeBatch([...readings(T0, T0 + 300, 5000), hidden]);
  const claimed = { deviceId: keys.deviceId, root: batch.tree.root.toString(), tFrom: T0, tTo: T0 + 300, integrity: batch.integrity, witness: batch.witness };
  at(T0 + 310);
  assert.equal((await server.commit({ ...claimed, signature: await keys.sign(commitmentMessage(claimed)) })).ok, true);
  at(T0 + 1100);
  const query = await asked(w, keys.deviceId, { tStart: T0 + 200, tEnd: T0 + 1100 });
  const response = await signedProof(keys, query.queryId, [await proofFor(batch, batch.samples.length - 1, query)]); // proves with the raw window
  assert.deepEqual(await server.respond(response), no("invalid-proof"));
});

test("a question about minutes no committed batch covers can't be answered from another batch", async () => {
  const w = await world();
  const { server, at } = w;
  const keys = await rogue(server);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  at(T0 + 310);
  assert.equal((await server.commit(await signCommitment(keys, batch))).ok, true);
  at(T0 + 1300);
  const query = await asked(w, keys.deviceId, { tStart: T0 + 1000, tEnd: T0 + 1200 });
  const response = await signedProof(keys, query.queryId, [{ root: batch.tree.root.toString(), proof: DUMMY_PROOF }]);
  assert.deepEqual(await server.respond(response), no("window-not-covered"));
});

test("a malformed proof is rejected without crashing the server", async () => {
  const { server, query } = await insideThenAsked();
  for (const proofs of [undefined, "x", [], [null], [{ root: "1" }], [{ root: "1", proof: { pi_a: "x" } }], [{ root: 1, proof: DUMMY_PROOF }], [{ root: "1", proof: DUMMY_PROOF }, { root: "2", proof: DUMMY_PROOF }]]) {
    const broken = { kind: "proof", queryId: query.queryId, zoneId: SITE.zoneId, proofs, signature: "" };
    assert.deepEqual(await server.respond(broken as unknown as ProofResponse), no("invalid-proof"), JSON.stringify(proofs)?.slice(0, 40));
  }
  assert.equal((await server.result(query.queryId))?.state, "waiting");
});

test("only the phone that was asked can answer, decline or refuse", async () => {
  const { server, query } = await insideThenAsked();
  const stranger = await createDeviceKeys();
  const decline = { kind: "decline" as const, queryId: query.queryId, signature: await stranger.sign(declineMessage(query.queryId)) };
  assert.deepEqual(await server.respond(decline), { ok: false, reason: "bad-signature" });
  const proof = await signedProof(stranger, query.queryId, [{ root: "1", proof: DUMMY_PROOF }]);
  assert.deepEqual(await server.respond(proof), { ok: false, reason: "bad-signature" });
  const refusal = { kind: "refuse" as const, queryId: query.queryId, reason: "too-narrow" as const, signature: await stranger.sign(refuseMessage(query.queryId, "too-narrow")) };
  assert.deepEqual(await server.respond(refusal), { ok: false, reason: "bad-signature" });
  assert.equal((await server.result(query.queryId))?.state, "waiting"); // nobody else can burn the question
});

test("an answer to a question that was never asked is rejected", async () => {
  const { server, phone } = await insideThenAsked();
  assert.deepEqual(await server.respond(await phone.decline("no-such-query")), { ok: false, reason: "unknown-query" });
});

test("an expired question can't be answered and reads as NO PROOF", async () => {
  const { server, phone, query, at } = await insideThenAsked();
  at(query.expiresAt + 1);
  assert.deepEqual(await server.pending(phone.deviceId), []);
  assert.deepEqual(await server.respond(await phone.decline(query.queryId)), { ok: false, reason: "expired" });
  assert.equal((await server.result(query.queryId))?.state, "no-proof");
});

// ---------------- outside, staying, and shapes ----------------

test("a phone can prove it was outside a zone; a proof that it was inside doesn't pass for that", async () => {
  const w = await world();
  const keys = await rogue(w.server);
  const batch = await makeBatch([...readings(T0, T0 + 150, 30), ...readings(T0 + 160, T0 + 300, 400)]); // inside, then 400 m north
  await sealed(w, keys, batch);
  const query = await asked(w, keys.deviceId, { side: "outside", tEnd: T0 + 300 });
  const inside = await proofFor(batch, 10, query);
  assert.deepEqual(await w.server.respond(await signedProof(keys, query.queryId, [inside])), no("invalid-proof"));
  const outside = await proofFor(batch, batch.samples.length - 1, query, { inside: false });
  assert.deepEqual(await w.server.respond(await signedProof(keys, query.queryId, [outside])), { ok: true, state: "proved" });
});

test("asked whether the phone stayed, the server wants a proof for each part of the time, in order", async () => {
  const w = await world();
  const keys = await rogue(w.server);
  const batch = await makeBatch(readings(T0, T0 + 300, 30));
  await sealed(w, keys, batch);
  const query = await asked(w, keys.deviceId, { tStart: T0, tEnd: T0 + 299, parts: 2 });
  const [early, late] = partsOf(query, 2);
  const [a, b] = [await proofFor(batch, 5, query, { window: early }), await proofFor(batch, 20, query, { window: late })];
  for (const wrong of [[a], [a, b, b], [b, a], [a, a]]) {
    assert.deepEqual(await w.server.respond(await signedProof(keys, query.queryId, wrong)), no("invalid-proof"));
  }
  const lost = await signedProof(keys, query.queryId, [a, { ...b, root: "12345" }]);
  assert.deepEqual(await w.server.respond(lost), { ...no("unknown-commitment"), root: "12345" }, "it says which batch it doesn't have");
  const complete = await signedProof(keys, query.queryId, [a, b]);
  assert.deepEqual(await w.server.respond({ ...complete, proofs: [a, a] }), no("bad-signature"));
  assert.deepEqual(await w.server.respond(complete), { ok: true, state: "proved" });
  const { proofs, evidence } = (await w.server.result(query.queryId))!;
  assert.deepEqual([proofs, evidence?.commitments.map((c) => c.root)], [[a, b], [a.root]], "the batch behind both comes once");
});

test("for a zone with corners, being in the circle around it isn't enough", async () => {
  const corners = [{ lat: 18.92, lon: 72.833 }, { lat: 18.92, lon: 72.837 }, { lat: 18.924, lon: 72.835 }];
  const yard: RegisteredZone = { zoneId: "yard", name: "Yard", ...shapeWith(corners) };
  const w = await world();
  await w.office.publish({ zones: [yard] });
  const keys = await rogue(w.server);
  const beside: Reading = { ...encodePoint(18.9235, 72.8335), t: T0 + 100 }; // in the circle, over the yard's edge
  const batch = await makeBatch([beside, { ...encodePoint(SITE.lat, SITE.lon), t: T0 + 200 }]);
  await sealed(w, keys, batch);
  const query = await asked(w, keys.deviceId, { zone: yard, tStart: T0, tEnd: T0 + 300 });
  const window = { tStart: T0 + 100, tEnd: T0 + 200 };
  await assert.rejects(proofFor(batch, 0, query, { area: yard, window }), "the circuit itself won't have it");
  const loose = await proofFor(batch, 0, query, { area: { ...bareShape(yard), corners: undefined }, window });
  assert.deepEqual(await w.server.respond(await signedProof(keys, query.queryId, [loose], "yard")), no("invalid-proof"));
  const honest = await proofFor(batch, 1, query, { area: yard, window });
  assert.deepEqual(await w.server.respond(await signedProof(keys, query.queryId, [honest], "yard")), { ok: true, state: "proved" });
  assert.deepEqual((await w.server.result(query.queryId))?.answeredZone, bareShape(yard), "the verifier gets the corners too");
});

// ---------------- QueryGuard's rulings ----------------

// The honest phone of insideThenAsked, asked about a 40 m circle beside the site's centre.
async function asksTooClose() {
  const w = await insideThenAsked();
  const query = await asked(w, w.phone.deviceId, { zone: { lat: 18.9222, lon: 72.8351, radiusMetres: 40 } });
  return { ...w, query };
}

test("the phone may answer for a wider registered zone, and the verifier gets that zone's numbers", async () => {
  const { server, office, phone, query } = await asksTooClose();
  assert.deepEqual(await server.respond(await phone.respond(query, COLABA)), { ok: true, state: "proved" });
  const result = (await server.result(query.queryId))!;
  // The numbers and nothing else: they are all a proof covers. A name would only be the
  // server's word for the place, so the dashboard takes it from the signed rules.
  assert.deepEqual([result.answeredZone, result.zone], [bareShape(COLABA), query.zone]);
  assert.equal(result.edition, office.registry().version, "and the edition of the rules that names it");
});

test("a proof counts only for a registered zone that contains the circle asked about", async () => {
  const { server, office, phone, query } = await asksTooClose();
  const elsewhere = await phone.respond(query, { ...COLABA, zoneId: "bandra" });
  assert.deepEqual(await server.respond(elsewhere), { ok: false, reason: "wrong-zone" });
  const madeUp = await phone.respond(query, { ...COLABA, zoneId: "made-up" });
  assert.deepEqual(await server.respond(madeUp), { ok: false, reason: "unknown-zone" });
  // A proof about one zone, sent as if it were about another.
  const swapped = await phone.respond(query, { ...SITE, zoneId: "colaba" });
  assert.deepEqual(await server.respond(swapped), { ok: false, reason: "invalid-proof" });
  // The zone is taken out of the registry before the answer arrives.
  const answer = await phone.respond(query, COLABA);
  await office.publish({ zones: [SITE] });
  assert.deepEqual(await server.respond(answer), { ok: false, reason: "unknown-zone" });
  assert.equal((await server.result(query.queryId))?.state, "waiting");
});

test("QueryGuard's refusal closes the question as REFUSED, with the phone's reason", async () => {
  const { server, phone, query } = await insideThenAsked();
  const refusal = await phone.refuse(query.queryId, "too-narrow", "explained");
  assert.deepEqual(await server.respond({ ...refusal, reason: "over-budget" } as typeof refusal), { ok: false, reason: "bad-signature" });
  assert.deepEqual(await server.respond(refusal), { ok: true, state: "refused" });
  const { state, refusal: reason, proofs, answeredZone } = (await server.result(query.queryId))!;
  assert.deepEqual([state, reason, proofs, answeredZone], ["refused", "too-narrow", null, null]);
  assert.deepEqual(await server.respond(refusal), { ok: false, reason: "not-pending" });
});

test("where refusals are uniform, a refusal, a phone that wasn't there and no answer at all look the same, all along", async () => {
  const w = await insideThenAsked();
  await w.office.publish({ policy: { ...DEFAULT_POLICY, refusals: "uniform" } });
  const wasnt = await asked(w, w.phone.deviceId, { zone: BANDRA });
  const never = await asked(w, w.phone.deviceId, { zone: BANDRA });
  w.at(T0 + 420);
  assert.deepEqual(await w.server.respond(await w.phone.refuse(w.query.queryId, "too-narrow", "uniform")), { ok: true, state: "no-proof" });
  w.at(T0 + 430);
  assert.deepEqual(await w.server.respond(await w.phone.respond(wasnt, BANDRA)), { ok: true, state: "no-proof" });
  assert.deepEqual((await w.server.pending(w.phone.deviceId)).map((q) => q.queryId), [never.queryId]);
  const seen = async ({ queryId }: Query) => {
    const { queryId: _id, zone: _zone, nonce: _nonce, signature: _signature, ...rest } = (await w.server.result(queryId))!;
    const logged = (await w.server.auditOf(VERIFIER)).entries.filter((e) => e.type === "answer" && JSON.parse(e.details).queryId === queryId);
    return { ...rest, logged: logged.map((e) => e.time) };
  };
  for (const [time, state, logged] of [[T0 + 1000, "waiting", []], [T0 + 1001, "no-proof", [T0 + 1000]]] as const) {
    w.at(time);
    const none = await seen(never);
    assert.deepEqual([none.state, none.answeredAt, none.logged], [state, null, logged]);
    assert.deepEqual([await seen(w.query), await seen(wasnt)], [none, none]);
  }
  const { used, nextAt } = (await w.server.phonesFor(VERIFIER)).devices[0];
  assert.deepEqual([used, nextAt], [3, null]);
});

// ---------------- privacy ----------------

test("after a full question and answer, the server has stored no coordinates", async () => {
  const { server, db, phone, query } = await insideThenAsked();
  assert.deepEqual(await server.respond(await phone.respond(query, SITE)), { ok: true, state: "proved" });
  // Everything in the database: every row of every table.
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => String(t.name));
  const stored = JSON.stringify(
    tables.map((name) => db.prepare(`SELECT * FROM ${name}`).all()),
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
  );
  const where = encodePoint(SITE.lat + 30 * NORTH, SITE.lon + 20 * EAST); // where the phone really was
  assert.ok(stored.length > 1000, "the database should hold the device, batch, question and proof");
  assert.ok(!stored.includes(where.lat.toString()), "latitude leaked to the server");
  assert.ok(!stored.includes(where.lon.toString()), "longitude leaked to the server");
});
