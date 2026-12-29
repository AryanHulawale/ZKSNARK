// The phone's bookkeeping: which readings it may record, which batches it may answer
// from, and that all of it survives being saved (as the web app does in IndexedDB).
// A stand-in prover returns a fixed proof, so these tests make no real proofs.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Groth16Proof } from "snarkjs";
import { createDeviceKeys, generateDeviceKeyPair, keysFromPair, verifySignature } from "../packages/core/src/device.ts";
import { commitmentMessage } from "../packages/core/src/commitment.ts";
import { CLEAN } from "../packages/core/src/integrity.ts";
import { ProverDevice, type Prove } from "../packages/core/src/prover.ts";
import { DEFAULT_RULES } from "../packages/core/src/server.ts";
import type { CircuitInput } from "../packages/core/src/circuit.ts";
import { declineMessage, proofMessage, refuseMessage, type Query } from "../packages/core/src/protocol.ts";
import { zoneFor } from "../packages/core/src/geo.ts";
import { makeSiteCode, SLOT_SECONDS, slotAt, witnessOf } from "../packages/core/src/siteCode.ts";
import { EAST, NORTH, SITE, T0 } from "./helpers.ts";

const FIXED_PROOF: Groth16Proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };
let proofsMade = 0;
const standIn: Prove = async () => {
  proofsMade += 1;
  return { proof: FIXED_PROOF };
};

// A question about site A. The prover answers for whichever registered zone QueryGuard
// picked; it checks nothing about the question itself.
function question(change: Partial<Query> = {}): Query {
  return {
    queryId: crypto.randomUUID(),
    verifierId: "site-a-security",
    deviceId: "any",
    zone: { lat: SITE.lat, lon: SITE.lon, radiusMetres: SITE.radiusMetres },
    side: "inside",
    parts: 1,
    purpose: "Attendance",
    tStart: T0 + 60,
    tEnd: T0 + 240,
    nonce: 42n,
    issuedAt: T0 + 400,
    expiresAt: T0 + 1000,
    signature: "",
    ...change,
  };
}

// One reading every 10 s, `north` metres from the site centre, with fixes this accurate.
function stay(phone: ProverDevice, from: number, to: number, north: number, accuracy?: number) {
  for (let t = from; t <= to; t += 10) phone.record(SITE.lat + north * NORTH, SITE.lon, t, { accuracy });
}

async function sealAccepted(phone: ProverDevice) {
  phone.accepted((await phone.closeBatch()).root);
}

test("readings must move forward in time: one that isn't after the last is ignored", async () => {
  const phone = await ProverDevice.create(standIn);
  assert.equal(phone.record(SITE.lat, SITE.lon, T0), true);
  assert.equal(phone.record(SITE.lat, SITE.lon, T0), false);
  assert.equal(phone.record(SITE.lat, SITE.lon, T0 - 5), false);
  assert.equal(phone.record(SITE.lat, SITE.lon, T0 + 10), true);
  await phone.closeBatch();
  assert.equal(phone.record(SITE.lat, SITE.lon, T0 + 10), false, "a new batch must start after the sealed one");
  assert.equal(phone.record(SITE.lat, SITE.lon, T0 + 20), true);
  assert.equal(phone.state.open.length, 1);
});

test("a reading that comes too late for the open batch has it sealed first", async () => {
  // The server takes no batch covering more than an hour. After a long sleep, a new reading
  // put with the old ones would be refused along with them.
  const phone = await ProverDevice.create(standIn);
  await phone.makeRoom(T0); // an empty batch takes any reading
  phone.record(SITE.lat, SITE.lon, T0);
  phone.record(SITE.lat, SITE.lon, T0 + 10);
  const held = () => [phone.state.open.length, phone.state.unsent.length];
  await phone.makeRoom(T0 + 3600);
  assert.deepEqual(held(), [2, 0]);
  await phone.makeRoom(T0 + 3601);
  assert.deepEqual(held(), [0, 1], "the next batch starts afresh");
  assert.equal(DEFAULT_RULES.maxBatchSpan, 3600);
});

test("a sealed batch isn't used to answer until the server has accepted it", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  const sealed = await phone.closeBatch();
  assert.equal((await phone.respond(question(), SITE)).kind, "decline");
  phone.accepted(sealed.root);
  const answer = await phone.respond(question(), SITE);
  assert.equal(answer.kind, "proof");
  assert.deepEqual(answer.kind === "proof" && answer.proofs.map((p) => p.root), [sealed.root]);
});

test("a batch the server refuses is dropped, so its readings are never used", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  const sealed = await phone.closeBatch();
  phone.rejected(sealed.root);
  phone.accepted(sealed.root); // too late: it's gone
  assert.deepEqual([phone.state.unsent.length, phone.state.batches.length], [0, 0]);
  assert.equal((await phone.respond(question(), SITE)).kind, "decline");
});

test("batches waiting for the server are signed again for a retry, oldest first", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 100, 30);
  const first = await phone.closeBatch();
  stay(phone, T0 + 110, T0 + 200, 30);
  const second = await phone.closeBatch();
  const retry = await phone.pendingCommitments();
  assert.deepEqual(retry.map((c) => [c.root, c.tFrom, c.tTo]), [[first.root, first.tFrom, first.tTo], [second.root, second.tFrom, second.tTo]]);
  for (const c of retry) assert.ok(await verifySignature(phone.publicKey, commitmentMessage(c), c.signature));
  phone.accepted(first.root);
  assert.deepEqual((await phone.pendingCommitments()).map((c) => c.root), [second.root]);
});

test("everything the phone holds survives a save and restore", async () => {
  const pair = await generateDeviceKeyPair();
  const phone = new ProverDevice(await keysFromPair(pair), standIn);
  stay(phone, T0, T0 + 300, 30);
  phone.accepted((await phone.closeBatch()).root);
  stay(phone, T0 + 310, T0 + 330, 30);
  const saved = structuredClone(phone.state); // what IndexedDB does to it

  const reopened = new ProverDevice(await keysFromPair(pair), standIn, saved);
  assert.equal(reopened.deviceId, phone.deviceId);
  assert.equal(reopened.state.open.length, 3);
  assert.equal(reopened.record(SITE.lat, SITE.lon, T0 + 330), false);
  const answer = await reopened.respond(question(), SITE);
  assert.equal(answer.kind, "proof");
  assert.ok(answer.kind === "proof" && answer.proofs[0].root === phone.state.batches[0].tree.root.toString());
});

test("history older than the phone keeps is forgotten, and can't answer any more", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  phone.accepted((await phone.closeBatch()).root);
  stay(phone, T0 + 310, T0 + 600, 30);
  phone.accepted((await phone.closeBatch()).root);
  assert.equal(phone.forgetBefore(T0 + 301), 1);
  assert.equal(phone.state.batches.length, 1);
  assert.equal((await phone.respond(question(), SITE)).kind, "decline");
});

test("a phone that was never inside declines without making a proof", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 400); // 400 m north of a 100 m zone
  phone.accepted((await phone.closeBatch()).root);
  const before = proofsMade;
  assert.equal((await phone.respond(question(), SITE)).kind, "decline");
  assert.equal(proofsMade, before);
});

test("a stored key pair gives back the same phone identity, and its signatures check out", async () => {
  const pair = await generateDeviceKeyPair();
  const [a, b] = [await keysFromPair(pair), await keysFromPair(pair)];
  assert.deepEqual([a.publicKey, a.deviceId], [b.publicKey, b.deviceId]);
  assert.ok(await verifySignature(b.publicKey, "hello", await a.sign("hello")));
  assert.notEqual((await createDeviceKeys()).deviceId, a.deviceId);
});

test("the phone can tell in advance whether answering would prove, without making a proof", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  phone.accepted((await phone.closeBatch()).root);
  const before = proofsMade;
  assert.equal(phone.canProve(question(), SITE), true);
  assert.equal(phone.canProve(question({ tStart: T0 + 400, tEnd: T0 + 500 }), SITE), false);
  assert.equal(phone.canProve(question(), { ...SITE, lat: SITE.lat + 0.01 }), false);
  assert.equal(proofsMade, before);
});

test("each sealed batch carries its integrity counts, checked from the previous batch's last reading", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 50, 30, 8);
  assert.deepEqual((await phone.closeBatch()).integrity, { readings: 6, ...CLEAN });
  phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 60, { accuracy: 8, simulated: true }); // 5 km in 10 s
  const second = await phone.closeBatch({ clockOff: true });
  assert.deepEqual(second.integrity, { readings: 1, ...CLEAN, simulated: 1, jumps: 1, clockOff: true });
});

test("the last sealed reading survives a save and restore, so the next batch is still checked from it", async () => {
  const pair = await generateDeviceKeyPair();
  const phone = new ProverDevice(await keysFromPair(pair), standIn);
  phone.record(SITE.lat, SITE.lon, T0, { accuracy: 8 });
  await phone.closeBatch();
  const reopened = new ProverDevice(await keysFromPair(pair), standIn, structuredClone(phone.state));
  reopened.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 10, { accuracy: 8 });
  assert.equal((await reopened.closeBatch()).integrity.jumps, 1);
});

test("the phone signs which fresh batch backs a step-up, as part of its answer", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  await sealAccepted(phone);
  const answer = await phone.respond(question(), SITE, { stepUp: "777" });
  if (answer.kind !== "proof") return assert.fail("expected a proof");
  assert.equal(answer.stepUp, "777");
  assert.ok(await verifySignature(phone.publicKey, proofMessage(answer), answer.signature));
  assert.equal(await verifySignature(phone.publicKey, proofMessage({ ...answer, stepUp: undefined }), answer.signature), false);
  const plain = await phone.respond(question(), SITE);
  assert.ok(plain.kind === "proof" && plain.stepUp === undefined);
});

test("a batch the server numbered after the question is never used to answer it, even after a restore", async () => {
  const pair = await generateDeviceKeyPair();
  const phone = new ProverDevice(await keysFromPair(pair), standIn);
  stay(phone, T0, T0 + 100, 30, 80); // coarse: MEDIUM
  phone.accepted((await phone.closeBatch()).root, 3);
  stay(phone, T0 + 110, T0 + 200, 30, 8); // HIGH, but it reached the server after the question
  const late = await phone.closeBatch();
  phone.accepted(late.root, 6);
  const asked = { ...question(), seq: 5 };

  assert.equal(phone.plan(asked, SITE)?.gate, "step-up", "answers from the batch sent before the question");
  const answer = await phone.respond(asked, SITE);
  assert.ok(answer.kind === "proof" && answer.proofs[0].root !== late.root);
  assert.equal(phone.plan({ ...asked, seq: 7 }, SITE)?.parts[0].root, late.root, "a question asked after it can use it");
  const reopened = new ProverDevice(await keysFromPair(pair), standIn, structuredClone(phone.state));
  assert.notEqual(reopened.plan(asked, SITE)?.parts[0].root, late.root, "the numbers are saved with the batches");
});

test("the fresh batch behind a step-up is never itself the proof, even when it falls in the window", async () => {
  let proved: CircuitInput | undefined;
  const phone = await ProverDevice.create(async (input) => ((proved = input), { proof: FIXED_PROOF }));
  stay(phone, T0, T0 + 300, 30, 80); // coarse: MEDIUM
  await sealAccepted(phone);
  const reachesAhead = { ...question(), tEnd: T0 + 500 }; // asked at T0 + 400, about up to T0 + 500
  phone.record(SITE.lat + 30 * NORTH, SITE.lon, T0 + 405, { accuracy: 8 });
  const fresh = await phone.closeBatch();
  phone.accepted(fresh.root);
  assert.equal(phone.plan(reachesAhead, SITE)?.parts[0].root, fresh.root, "on its own, the fresh batch would be the best proof");
  assert.notEqual(phone.plan(reachesAhead, SITE, { stepUp: fresh.root })?.parts[0].root, fresh.root);
  const answer = await phone.respond(reachesAhead, SITE, { stepUp: fresh.root });
  assert.ok(answer.kind === "proof" && answer.proofs[0].root !== fresh.root, "proved from the fresh batch");
  assert.equal(proved?.tEnd, String(T0 + 300)); // the coarse batch's window
});

test("which of several batches it proves from gives nothing away about the others", async () => {
  // The verifier sees which minute a proof comes from. Taking the first one inside, say,
  // would tell it when the phone arrived.
  const picked = new Set<number>();
  for (let i = 0; i < 8; i += 1) {
    const phone = await ProverDevice.create(standIn);
    for (let k = 0; k < 6; k += 1) {
      phone.record(SITE.lat, SITE.lon, T0 + k * 60);
      await sealAccepted(phone);
    }
    const asked = question({ tStart: T0, tEnd: T0 + 300 });
    const plan = phone.plan(asked, SITE)!;
    assert.deepEqual(phone.plan(asked, SITE), plan, "asked again, it is the same one");
    const response = await phone.respond(asked, SITE);
    assert.ok(response.kind === "proof" && response.proofs[0].root === plan.parts[0].root, "and the one that was planned");
    picked.add((plan.parts[0].window.tStart - T0) / 60);
  }
  assert.ok(picked.size > 1, "eight phones all took the same one of six"); // by chance: once in 280,000 runs
});

test("a batch the phone is told to forget is never used again", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 100, 20);
  await sealAccepted(phone);
  stay(phone, T0 + 110, T0 + 200, 20);
  await sealAccepted(phone);
  const asked = question({ tStart: T0, tEnd: T0 + 300 });
  const first = phone.plan(asked, SITE)!.parts[0].root;
  phone.forget(first);
  const second = phone.plan(asked, SITE)!.parts[0].root;
  assert.notEqual(second, first);
  phone.forget(second);
  assert.equal(phone.plan(asked, SITE), undefined);
  assert.deepEqual(phone.state.batches, []);
});

test("before answering, the phone works out what the gate will make of its proof", async () => {
  const gate = (phone: ProverDevice) => phone.plan(question(), SITE)?.gate;

  const good = await ProverDevice.create(standIn);
  stay(good, T0, T0 + 300, 30, 8);
  await sealAccepted(good);
  assert.deepEqual([good.plan(question(), SITE)?.assessment.level, gate(good)], ["high", "proceed"]);

  const coarse = await ProverDevice.create(standIn);
  stay(coarse, T0, T0 + 300, 30, 80);
  await sealAccepted(coarse);
  assert.deepEqual([coarse.plan(question(), SITE)?.assessment.level, gate(coarse)], ["medium", "step-up"]);

  const jumpy = await ProverDevice.create(standIn);
  stay(jumpy, T0, T0 + 100, 30, 8);
  jumpy.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 110, { accuracy: 8 });
  await sealAccepted(jumpy);
  assert.deepEqual([jumpy.plan(question(), SITE)?.assessment.level, gate(jumpy)], ["low", "deny"]);

  // A clean batch, but the batch after it starts 5 km away: the jump taints it.
  const tainted = await ProverDevice.create(standIn);
  stay(tainted, T0, T0 + 300, 30, 8);
  await sealAccepted(tainted);
  tainted.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 310, { accuracy: 8 });
  const low = await tainted.closeBatch();
  assert.equal(gate(tainted), "proceed", "the server doesn't know about a batch it hasn't accepted");
  tainted.accepted(low.root);
  const plan = tainted.plan(question(), SITE);
  assert.deepEqual([plan?.assessment.level, plan?.gate, plan?.taintedBy], ["high", "deny", { tFrom: T0 + 310, tTo: T0 + 310 }]);

  const outside = await ProverDevice.create(standIn);
  stay(outside, T0, T0 + 300, 400, 8);
  await sealAccepted(outside);
  assert.equal(outside.plan(question(), SITE), undefined);
});

// ---------------- QueryGuard's rulings ----------------

test("the proof is about the registered zone QueryGuard picked, whatever circle was asked about", async () => {
  let proved: CircuitInput | undefined;
  const phone = await ProverDevice.create(async (input) => ((proved = input), { proof: FIXED_PROOF }));
  stay(phone, T0, T0 + 300, 400); // 400 m north of the site
  await sealAccepted(phone);
  const wider = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 };
  assert.equal((await phone.respond(question(), SITE)).kind, "decline", "outside the zone asked about");
  const answer = await phone.respond(question(), wider);
  if (answer.kind !== "proof") return assert.fail("inside the wider zone");
  assert.equal(answer.zoneId, "colaba");
  assert.ok(await verifySignature(phone.publicKey, proofMessage(answer), answer.signature));
  const { cLat, cLon, kLat, kLon, r } = zoneFor(wider);
  assert.deepEqual([proved?.cLat, proved?.cLon, proved?.kLat, proved?.kLon, proved?.r], [cLat, cLon, kLat, kLon, r].map(String));
});

test("a refusal gives QueryGuard's reason, or reads as an ordinary decline when refusals are uniform", async () => {
  const phone = await ProverDevice.create(standIn);
  const explained = await phone.refuse("q-1", "over-budget", "explained");
  assert.ok(explained.kind === "refuse" && explained.reason === "over-budget");
  assert.ok(await verifySignature(phone.publicKey, refuseMessage("q-1", "over-budget"), explained.signature));
  const uniform = await phone.refuse("q-1", "over-budget", "uniform");
  assert.deepEqual(Object.keys(uniform).sort(), Object.keys(await phone.decline("q-1")).sort(), "nothing sets it apart from a decline");
  assert.equal(uniform.kind, "decline");
  assert.ok(await verifySignature(phone.publicKey, declineMessage("q-1"), uniform.signature));
});

// ---------------- was it outside, and did it stay ----------------

test("asked whether it was outside, the phone proves it from a reading outside, and only then", async () => {
  let proved: CircuitInput | undefined;
  const phone = await ProverDevice.create(async (input) => ((proved = input), { proof: FIXED_PROOF }));
  stay(phone, T0, T0 + 300, 30);
  await sealAccepted(phone);
  assert.equal((await phone.respond(question({ side: "outside" }), SITE)).kind, "decline", "it was inside all along");
  stay(phone, T0 + 310, T0 + 400, 400);
  await sealAccepted(phone);
  const wider = question({ side: "outside", tEnd: T0 + 400 });
  assert.equal((await phone.respond(wider, SITE)).kind, "proof");
  assert.equal(proved?.inside, "0");
  assert.equal((await phone.respond({ ...wider, side: "inside" }, SITE)).kind, "proof", "it was both, one after the other");
  assert.equal(proved?.inside, "1");
});

test("asked whether it stayed, the phone needs a reading inside for every part of the time", async () => {
  const inputs: CircuitInput[] = [];
  const phone = await ProverDevice.create(async (input) => (inputs.push(input), { proof: FIXED_PROOF }));
  for (let minute = 0; minute < 6; minute += 1) {
    stay(phone, T0 + minute * 60, T0 + minute * 60 + 50, minute === 3 ? 400 : 30); // out for the fourth minute
    await sealAccepted(phone);
  }
  const over = (from: number, minutes: number, parts: number) => question({ tStart: T0 + from * 60, tEnd: T0 + (from + minutes) * 60 - 1, parts });
  const answer = await phone.respond(over(0, 3, 3), SITE);
  assert.ok(answer.kind === "proof");
  const roots = phone.state.batches.map((b) => b.tree.root.toString());
  assert.deepEqual(answer.proofs.map((p) => p.root), roots.slice(0, 3), "one proof for each minute, in order");
  assert.deepEqual(inputs.map((i) => [Number(i.tStart) - T0, Number(i.tEnd) - T0]), [[0, 50], [60, 110], [120, 170]]);
  assert.ok(await verifySignature(phone.publicKey, proofMessage(answer), answer.signature));
  assert.equal((await phone.respond(over(0, 6, 6), SITE)).kind, "decline", "it was away for one part");
  assert.equal((await phone.respond(over(0, 6, 3), SITE)).kind, "proof", "but there at some moment of every two minutes");
});

test("a stay is only as good as the worst batch behind it", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 50, 30, 8);
  await sealAccepted(phone);
  stay(phone, T0 + 60, T0 + 110, 30, 80); // coarse: MEDIUM
  await sealAccepted(phone);
  const minutes = question({ tStart: T0, tEnd: T0 + 119, parts: 2 });
  assert.deepEqual([phone.plan(minutes, SITE)?.assessment.level, phone.plan(minutes, SITE)?.gate], ["medium", "step-up"]);
  // A jump over an hour later taints the second part only, and with it the whole answer.
  phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 110 + 3600, { accuracy: 8 });
  phone.record(SITE.lat, SITE.lon, T0 + 111 + 3600, { accuracy: 8 });
  await sealAccepted(phone);
  assert.deepEqual([phone.plan(minutes, SITE)?.gate, phone.plan(minutes, SITE)?.taintedBy], ["deny", { tFrom: T0 + 3710, tTo: T0 + 3711 }]);
  assert.equal(phone.plan({ ...minutes, parts: 1, tEnd: T0 + 50 }, SITE)?.gate, "proceed");
});

// ---------------- what the owner keeps back ----------------

test("a reading the owner keeps back is never used, though the batch around it may be", async () => {
  let proved: CircuitInput | undefined;
  const phone = await ProverDevice.create(async (input) => ((proved = input), { proof: FIXED_PROOF }));
  stay(phone, T0, T0 + 300, 30);
  await sealAccepted(phone);
  phone.keepBack((s) => s.t < BigInt(T0 + 200));
  assert.ok(phone.canProve(question(), SITE));
  await phone.respond(question(), SITE);
  assert.equal(proved?.t, String(T0 + 200));
  phone.keepBack(() => true);
  assert.equal(phone.plan(question(), SITE), undefined);
  assert.equal((await phone.respond(question(), SITE)).kind, "decline");
  assert.equal((await phone.respond(question({ side: "outside" }), { ...SITE, lat: 19 })).kind, "decline", "nor to prove it was elsewhere");
});

test("only the owner can be told that an answer was kept back, and only when there was one", async () => {
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 300, 30);
  await sealAccepted(phone);
  assert.equal(phone.keptBack(question(), SITE), false, "nothing is kept back");
  phone.keepBack((s) => s.t < BigInt(T0 + 200));
  assert.equal(phone.keptBack(question(), SITE), false, "a reading that may be used does as well");
  phone.keepBack(() => true);
  assert.equal(phone.keptBack(question(), SITE), true);
  assert.equal(phone.keptBack(question(), { ...SITE, lat: 19 }), false, "it wasn't there");
  assert.equal(phone.plan(question(), SITE), undefined, "looking doesn't let it be used");
});

test("while the phone stays somewhere, its readings are sealed at one remembered spot, but checked as they came", async () => {
  const pair = await generateDeviceKeyPair();
  let phone = new ProverDevice(await keysFromPair(pair), standIn);
  const wander = (t: number) => [Math.sin(t) * 6, Math.cos(t * 1.7) * 6]; // metres, as GPS does
  const spots = new Set<string>();
  for (let t = T0; t < T0 + 1200; t += 10) {
    const [north, east] = wander(t);
    phone.record(SITE.lat + north * NORTH, SITE.lon + east * EAST, t, { accuracy: 8 });
    if ((t - T0) % 60 === 50) await sealAccepted(phone);
    if (t === T0 + 590) phone = new ProverDevice(await keysFromPair(pair), standIn, structuredClone(phone.state)); // the page reloads
  }
  for (const s of phone.state.batches.slice(4).flatMap((b) => b.samples)) spots.add(`${s.lat},${s.lon}`);
  assert.equal(spots.size, 1);
  assert.equal(phone.state.places?.places.length, 1);
  // The GPS jumps away and back while the phone still counts as being in its place.
  phone.record(SITE.lat + 70 * NORTH, SITE.lon, T0 + 1200, { accuracy: 0.1 });
  assert.equal((await phone.closeBatch()).integrity.tooPrecise, 1);
  assert.deepEqual(phone.state.unsent[0].samples.map((s) => `${s.lat},${s.lon}`), [...spots]);
});

test("the motion sensor's word goes into the checks", async () => {
  const phone = await ProverDevice.create(standIn);
  phone.record(SITE.lat, SITE.lon, T0, { accuracy: 8, still: true });
  phone.record(SITE.lat + 400 * NORTH, SITE.lon, T0 + 60, { accuracy: 8, still: true });
  assert.equal((await phone.closeBatch()).integrity.glides, 1);
});

test("a slow drift is followed over many batches, from where the phone came to rest, and after a restore", async () => {
  const pair = await generateDeviceKeyPair();
  let phone = new ProverDevice(await keysFromPair(pair), standIn);
  const glides: number[] = [];
  for (let t = 0; t < 360; t += 10) {
    phone.record(SITE.lat + t * NORTH, SITE.lon, T0 + t, { accuracy: 8, still: true }); // a metre a second
    if (t % 60 !== 50) continue;
    glides.push((await phone.closeBatch()).integrity.glides);
    phone = new ProverDevice(await keysFromPair(pair), standIn, structuredClone(phone.state));
  }
  assert.deepEqual(glides, [0, 0, 1, 0, 0, 1], "at 150 m and 300 m");
});

test("a phone saved by an earlier version takes its last reading for where it came to rest", async () => {
  const pair = await generateDeviceKeyPair();
  const before = new ProverDevice(await keysFromPair(pair), standIn);
  before.record(SITE.lat, SITE.lon, T0, { accuracy: 8 });
  await before.closeBatch();
  const { rest, ...saved } = structuredClone(before.state);
  assert.ok(rest && saved.last, "that version kept only the last reading");
  const phone = new ProverDevice(await keysFromPair(pair), standIn, saved);
  phone.record(SITE.lat + 400 * NORTH, SITE.lon, T0 + 60, { accuracy: 8, still: true });
  assert.equal((await phone.closeBatch()).integrity.glides, 1);
});

// ---------------- site codes ----------------

test("which of its codes a phone opens is a matter of luck, so it doesn't show when it came", async () => {
  const site = await createDeviceKeys();
  const zone = { ...SITE, siteKey: site.publicKey };
  const opened = new Set<number>();
  for (let n = 0; n < 20; n += 1) {
    const phone = await ProverDevice.create(standIn);
    for (const t of [T0 + 60, T0 + 180]) {
      stay(phone, t, t, 30);
      phone.accepted((await phone.closeBatch({ code: await makeSiteCode(site, zone.zoneId, t) })).root);
    }
    const code = phone.plan(question(), zone)?.site;
    assert.ok(code && code !== "missing");
    assert.deepEqual(phone.plan(question(), zone)?.site, code, "but the same one each time");
    opened.add(code.slot);
  }
  assert.deepEqual([...opened].sort(), [slotAt(T0 + 60), slotAt(T0 + 180)]);
});

test("for a zone with a site key, the phone opens a code it scanned there in the time asked about", async () => {
  const site = await createDeviceKeys();
  const zone = { ...SITE, siteKey: site.publicKey };
  const phone = await ProverDevice.create(standIn);
  stay(phone, T0, T0 + 100, 30);
  await sealAccepted(phone);
  assert.equal(phone.plan(question(), zone)?.site, "missing");
  assert.equal(phone.plan(question(), SITE)?.site, null, "a zone without a site key needs none");
  assert.equal(phone.plan(question({ side: "outside" }), { ...zone, lat: SITE.lat + 0.02 })?.site, null, "nor does a proof of not being there");
  const without = await phone.respond(question(), zone);
  assert.ok(without.kind === "proof" && without.site === undefined, "the proof goes without; the server decides");

  stay(phone, T0 + 110, T0 + 120, 30);
  const code = await makeSiteCode(site, zone.zoneId, T0 + 120);
  const sealed = await phone.closeBatch({ code });
  assert.equal(phone.plan(question(), zone)?.site, "missing", "until the server has the batch");
  phone.accepted(sealed.root, 7);
  const answer = await phone.respond(question({ seq: 8 }), zone);
  assert.ok(answer.kind === "proof" && answer.site);
  assert.deepEqual([answer.site.root, answer.site.slot, answer.site.code], [sealed.root, slotAt(T0 + 120), code.code]);
  assert.equal(await witnessOf({ ...answer.site, zoneId: zone.zoneId }), sealed.witness);
  assert.ok(await verifySignature(phone.publicKey, proofMessage(answer), answer.signature));

  // Not one from another time, for another zone, sent after the question, or kept back.
  const startOf = (slot: number) => slot * SLOT_SECONDS;
  assert.equal(phone.plan(question({ tStart: T0, tEnd: startOf(code.slot) - 1 }), zone)?.site, "missing");
  assert.equal(phone.plan(question(), { ...zone, zoneId: "gate-2" })?.site, "missing");
  assert.equal(phone.plan(question({ seq: 6 }), zone)?.site, "missing");
  phone.keepBack((s) => s.t === BigInt(T0 + 120));
  assert.equal(phone.plan(question({ seq: 8 }), zone)?.site, "missing");
});
