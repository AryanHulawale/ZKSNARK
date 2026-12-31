// The verifier's own check of an answer. The dashboard runs this same code in the
// browser, so a verifier needn't take the server's word that a phone proved anything,
// that the assurance gate judged the evidence by the phone's own signed counts, or that
// the question answered is the one it asked.
// Honest answers pass, PROVED and DENIED alike; each way a server could pass off a wrong
// one is refused.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Groth16Proof } from "snarkjs";
import { buildApp } from "../apps/api/src/app.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { ProverDevice, type FixInfo } from "../packages/core/src/prover.ts";
import { createDeviceKeys, fingerprint, type DeviceKeys } from "../packages/core/src/device.ts";
import { bareShape } from "../packages/core/src/geo.ts";
import type { SignedCommitment } from "../packages/core/src/commitment.ts";
import { publicSignals } from "../packages/core/src/circuit.ts";
import { effectiveWindow, queryFromJson, queryToJson, signQuestion, type RootProof } from "../packages/core/src/protocol.ts";
import type { RegisteredZone } from "../packages/core/src/registry.ts";
import { makeSiteCode, type SiteCode } from "../packages/core/src/siteCode.ts";
import { checkAnswer, type Verdict } from "../packages/core/src/check.ts";
import type { LoggedJson } from "../packages/core/src/log.ts";
import { makeLogKey } from "../packages/core/src/logbook.ts";
import { checkReceipt, readReceipt, receiptFor, type Receipt } from "../packages/core/src/receipt.ts";
import { signRegistry, type Registry } from "../packages/core/src/registry.ts";
import { prove, verify, shutdown } from "../packages/core/src/zk.ts";
import type { EditionJson, ResultJson } from "../packages/core/src/wire.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { NORTH, openOffice, questionFrom, SITE, T0 } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COLABA: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 };
const BANDRA: RegisteredZone = { zoneId: "bandra", name: "Bandra", lat: 19.055, lon: 72.83, radiusMetres: 400 }; // 15 km away
const site = await createDeviceKeys(); // the key of the hall's screen
const HALL: RegisteredZone = { zoneId: "hall", name: "Hall", lat: 18.922, lon: 72.835, radiusMetres: 150, siteKey: site.publicKey };
const ZONES = [SITE, COLABA, BANDRA, HALL];

let desk: DeviceKeys; // the key that signs site A's questions
let honest: ResultJson; // PROVED from a batch rated HIGH, as the dashboard receives it
let widened: ResultJson; // PROVED for a wider zone than the circle asked about
let stayed: ResultJson; // PROVED in each of three parts of the time, from two batches
let away: ResultJson; // PROVED to have been outside a zone
let scanned: ResultJson; // PROVED in a zone with a site key, with a code from its screen
let unscanned: ResultJson; // DENIED: the same zone, and no code
let steppedUp: ResultJson; // PROVED from a batch rated MEDIUM, with a fresh fix after the question
let jumped: ResultJson; // DENIED: the batch has a jump in it
let tainted: ResultJson; // DENIED: a batch rated HIGH, but the next one has a jump
let onRecord: LoggedJson; // what the server's log says about `honest`
let rules: EditionJson; // the edition `honest`, `away` and `unscanned` were judged by
let authorizer: DeviceKeys; // who signed it
let elsewhere: { far: SignedCommitment; clean: SignedCommitment }; // more batches signed by the tainted phone
let forgery: { proofs: RootProof[]; publicKey: string; commitment: SignedCommitment };

// A server and a phone that lets site A ask about it, spoken to over HTTP.
async function online() {
  let clock = T0;
  const server = new Server({ now: () => clock, store: new SqliteStore() });
  const app = buildApp({ server });
  const office = await openOffice(server, { zones: ZONES });
  const asker = await office.hire("site-a-security", "Site A");
  asker.keys = desk ??= asker.keys; // one key for every world, approved in each
  await office.publish({ verifiers: office.registry().verifiers.map((v) => ({ ...v, publicKey: desk.publicKey })) });
  const call = async (method: "GET" | "POST", url: string, body?: unknown, headers: Record<string, string> = {}) =>
    (await app.inject({ method, url, payload: body as object, headers })).json();
  const phone = await ProverDevice.create(prove);
  await call("POST", "/api/devices", { publicKey: phone.publicKey });
  await call("POST", "/api/consents", await phone.consent("site-a-security", "grant", T0));

  return {
    phone,
    office,
    // One reading every 10 s, `north` metres north of the centre.
    stay(from: number, to: number, north: number, fix: FixInfo = {}) {
      for (let t = from; t <= to; t += 10) phone.record(SITE.lat + north * NORTH, SITE.lon, t, fix);
    },
    // Seal what the phone recorded, with a site code it scanned if any, and send it at
    // time t. Returns the batch's root.
    async seal(t: number, code?: SiteCode): Promise<string> {
      clock = t;
      const sealed = await phone.closeBatch({ code });
      const receipt = await call("POST", "/api/commitments", sealed);
      assert.equal(receipt.ok, true);
      phone.accepted(sealed.root, receipt.seq);
      return sealed.root;
    },
    // What the log says about a question, once the server has signed that far.
    async onRecord(queryId: string): Promise<LoggedJson> {
      clock = T0 + 500;
      return (await call("GET", `/api/queries/${queryId}/log`, undefined, { authorization: `Bearer ${asker.token}` })).logged;
    },
    // Site A asks at T0 + 400 about T0 + 60 to T0 + 240; the phone reads its inbox.
    async ask(about: Parameters<typeof questionFrom>[3] = {}) {
      clock = T0 + 400;
      const auth = { authorization: `Bearer ${asker.token}` };
      const question = await questionFrom(asker, phone.deviceId, clock, about);
      const { queryId, verifierId: _, ...body } = queryToJson(question);
      const asked = await call("POST", "/api/queries", body, auth);
      assert.equal(asked.queryId, queryId, "the server works out the same id");
      const inbox = await call("GET", `/api/devices/${phone.deviceId}/inbox`, undefined, {
        "x-qg-time": String(clock),
        "x-qg-signature": await phone.inboxSignature(clock),
      });
      const query = queryFromJson(inbox.queries[0]);
      return {
        query,
        // The phone answers for a registered zone (naming a fresh batch for a step-up); the
        // verifier reads the result.
        async answer(stepUp?: string, zone = SITE): Promise<ResultJson> {
          await call("POST", "/api/responses", await phone.respond(query, zone, { stepUp }));
          return call("GET", `/api/queries/${queryId}`, undefined, auth);
        },
      };
    },
  };
}

before(async () => {
  await ensureArtifacts();

  const high = await online(); // 30 m north: inside the 100 m zone
  high.stay(T0, T0 + 300, 30);
  await high.seal(T0 + 310);
  const honestQuestion = await high.ask();
  honest = await honestQuestion.answer();
  assert.equal(honest.state, "proved");
  widened = await (await high.ask({ zone: { ...SITE, radiusMetres: 40 } })).answer(undefined, COLABA);
  assert.deepEqual([widened.state, widened.answeredZone?.radiusMetres], ["proved", COLABA.radiusMetres]);
  away = await (await high.ask({ zone: BANDRA, side: "outside" })).answer(undefined, BANDRA);
  assert.equal(away.state, "proved");
  unscanned = await (await high.ask({ zone: HALL })).answer(undefined, HALL);
  assert.deepEqual([unscanned.state, unscanned.assurance?.site], ["denied", "missing"]);
  onRecord = await high.onRecord(honest.queryId);
  authorizer = high.office.authorizer;
  rules = { authorizer: authorizer.publicKey, registry: high.office.registry() };

  const student = await online(); // inside, in two batches; the second holds a code
  student.stay(T0, T0 + 150, 30);
  await student.seal(T0 + 155);
  student.stay(T0 + 160, T0 + 300, 30);
  await student.seal(T0 + 310, await makeSiteCode(site, "hall", T0 + 200));
  stayed = await (await student.ask({ parts: 3 })).answer();
  assert.deepEqual([stayed.state, stayed.proofs?.length, stayed.evidence?.commitments.length], ["proved", 3, 2]);
  scanned = await (await student.ask({ zone: HALL })).answer(undefined, HALL);
  assert.deepEqual([scanned.state, scanned.assurance?.site], ["proved", "seen"]);

  const medium = await online(); // inside, but every fix 80 m coarse
  medium.stay(T0, T0 + 300, 30, { accuracy: 80 });
  await medium.seal(T0 + 310);
  const question = await medium.ask();
  medium.phone.record(SITE.lat + 30 * NORTH, SITE.lon, T0 + 405, { accuracy: 8 });
  steppedUp = await question.answer(await medium.seal(T0 + 406));
  assert.deepEqual([steppedUp.state, steppedUp.assurance?.level], ["proved", "medium"]);

  const jumpy = await online(); // 5 km away, then inside ten seconds later
  jumpy.stay(T0, T0 + 100, 5000);
  jumpy.stay(T0 + 110, T0 + 300, 30);
  await jumpy.seal(T0 + 310);
  jumped = await (await jumpy.ask()).answer();
  assert.deepEqual([jumped.state, jumped.assurance?.level], ["denied", "low"]);

  const near = await online(); // inside, then 5 km away twenty seconds later
  near.stay(T0, T0 + 300, 30);
  await near.seal(T0 + 310);
  near.phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 320);
  await near.seal(T0 + 330);
  tainted = await (await near.ask()).answer();
  assert.deepEqual([tainted.state, tainted.assurance?.level, tainted.assurance?.taintedBy?.level], ["denied", "high", "low"]);
  // Two more batches the same phone signs but never sends: one rated LOW hours later
  // (a fix claiming half a metre), one rated HIGH right after the jump.
  near.phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 340, { accuracy: 8 });
  const clean = await near.phone.closeBatch();
  near.phone.record(SITE.lat + 5000 * NORTH, SITE.lon, T0 + 9000, { accuracy: 0.5 });
  elsewhere = { clean, far: await near.phone.closeBatch() };

  // A server answering for the phone: it makes up a reading inside the zone, seals it in
  // a batch under a key of its own and proves from it. The proof itself is valid.
  const { query } = honestQuestion;
  const forger = await ProverDevice.create(prove);
  forger.record(SITE.lat, SITE.lon, T0 + 100);
  const forged = await forger.closeBatch();
  forger.accepted(forged.root);
  const answer = await forger.respond(query, SITE);
  assert.ok(answer.kind === "proof");
  forgery = { proofs: answer.proofs, publicKey: forger.publicKey, commitment: forged };
  const claim = { root: forged.root, nonce: query.nonce, inside: true, area: SITE, window: effectiveWindow(query, forged)! };
  assert.equal(await verify(publicSignals(claim), answer.proofs[0].proof), true);
});

after(shutdown);

const tampered = (change: (r: ResultJson) => void, from = honest): ResultJson => {
  const copy = structuredClone(from);
  change(copy);
  return copy;
};

const check = (result: ResultJson, ownKey = desk.publicKey, zones = ZONES): Promise<Verdict> =>
  checkAnswer(result, { verifyProof: (signals: string[], proof: Groth16Proof) => verify(signals, proof), ownKey, zones });

async function refusal(result: ResultJson, zones = ZONES): Promise<string> {
  const verdict = await check(result, desk.publicKey, zones);
  if (verdict.valid) assert.fail("a wrong answer passed the check");
  return verdict.reason;
}

// ---------------- the proofs ----------------

test("an honest answer passes the verifier's own check", async () => {
  for (const result of [honest, stayed, away]) assert.deepEqual(await check(result), { valid: true });
});

test("an answer with no proof has nothing to check", async () => {
  const none = tampered((r) => Object.assign(r, { state: "no-proof", proofs: null, assurance: null, evidence: null }));
  assert.match(await refusal(none), /no proof/);
  assert.match(await refusal(tampered((r) => void (r.proofs = []))), /no proof/);
});

// ---- the question ----

// The verifier's own key signs another question over this result: what a server would
// need, and can't make.
async function signedAgain(change: Partial<ResultJson>, from = honest): Promise<ResultJson> {
  const altered = { ...structuredClone(from), ...change };
  return { ...altered, ...queryToJson(await signQuestion(desk, queryFromJson(altered))) };
}

test("a result for a question this verifier never signed is refused", async () => {
  const changes: ((r: ResultJson) => void)[] = [
    (r) => void (r.zone.radiusMetres = 200),
    (r) => void (r.zone.lat += 0.001),
    (r) => void (r.tEnd += 60),
    (r) => void (r.deviceId = widened.deviceId.toLowerCase()),
    (r) => void (r.nonce = String(BigInt(r.nonce) + 1n)),
    (r) => void (r.queryId = widened.queryId),
    (r) => void (r.issuedAt += 1),
    (r) => void (r.purpose = "Marketing"),
    (r) => void (r.side = "outside"),
    (r) => void (r.parts = 2),
    (r) => void (r.signature = widened.signature),
  ];
  for (const change of changes) assert.match(await refusal(tampered(change)), /isn't one that your key signed/);
  const verdict = await check(honest, (await createDeviceKeys()).publicKey);
  assert.ok(!verdict.valid && /isn't one that your key signed/.test(verdict.reason));
});

test("a proof made for another question is refused: the nonce is this question's own", async () => {
  assert.match(await refusal(await signedAgain({ nonce: String(BigInt(honest.nonce) + 1n) })), /doesn't verify/);
});

test("a proof that a phone was somewhere doesn't pass for one that it wasn't, or the other way round", async () => {
  assert.match(await refusal(await signedAgain({ side: "outside" })), /doesn't verify/);
  assert.match(await refusal(await signedAgain({ side: "inside" }, away)), /doesn't verify/);
});

test("each part of the time needs its own proof, in order", async () => {
  const wrong: ((r: ResultJson) => void)[] = [
    (r) => void r.proofs!.pop(),
    (r) => void r.proofs!.push(r.proofs![2]),
  ];
  for (const change of wrong) assert.match(await refusal(tampered(change, stayed)), /each part/);
  assert.match(await refusal(await signedAgain({ parts: 3 })), /each part/);
  assert.match(await refusal(tampered((r) => void r.proofs!.reverse(), stayed)), /outside its batch|doesn't verify/);
  assert.match(await refusal(tampered((r) => void (r.proofs![1] = r.proofs![0]), stayed)), /doesn't verify/);
});

// ---- the zone ----

test("an answer about a wider zone passes, as long as it contains the circle asked about", async () => {
  assert.deepEqual(await check(widened), { valid: true });
  const beside = await signedAgain({ zone: { ...SITE, lat: SITE.lat + 0.02, radiusMetres: 40 } }, widened);
  assert.match(await refusal(beside), /doesn't contain/);
  assert.match(await refusal(await signedAgain({ zone: { ...SITE, radiusMetres: 101 } })), /doesn't contain/, "a metre wider than the zone answered for");
});

test("the zone shown with an answer must be in the signed rules, and the one the proof is about", async () => {
  const changes: Partial<RegisteredZone>[] = [{ lat: 18.922001 }, { lon: 72.835001 }, { radiusMetres: 101 }];
  for (const change of changes) {
    const moved = tampered((r) => void (r.answeredZone = { ...r.answeredZone!, ...change }));
    assert.match(await refusal(moved), /isn't in the rules/, JSON.stringify(change));
  }
  assert.match(await refusal(honest, [COLABA, BANDRA]), /isn't in the rules/);
  assert.match(await refusal(tampered((r) => void (r.answeredZone = null))), /which zone/);
  assert.match(await refusal(tampered((r) => void (r.answeredZone = bareShape(COLABA)))), /doesn't verify/, "registered, and around the circle, but not the proof's");
});

// ---- the time, the phone and the proof ----

test("a proof about another time than the question's is refused, by a second", async () => {
  for (const window of [{ tEnd: honest.tEnd - 1 }, { tStart: honest.tStart + 1 }]) {
    assert.match(await refusal(await signedAgain(window)), /doesn't verify/, JSON.stringify(window));
  }
});

test("a proof under a key that isn't the phone's is refused: the key must hash to the phone's id", async () => {
  const stranger = await createDeviceKeys();
  assert.match(await refusal(tampered((r) => void (r.evidence!.publicKey = stranger.publicKey))), /isn't this phone's/);
});

test("a proof from a batch other than the one the phone signed is refused", async () => {
  assert.match(await refusal(tampered((r) => void (r.proofs![0].root = forgery.commitment.root))), /batch this phone sealed/);
  assert.match(await refusal(tampered((r) => void r.evidence!.commitments.pop(), stayed)), /batch this phone sealed/);
});

test("a commitment the phone didn't sign is refused, each one of them", async () => {
  assert.match(await refusal(tampered((r) => void (r.evidence!.commitments[0].tTo += 1))), /signature/);
  for (const i of [0, 1]) assert.match(await refusal(tampered((r) => void (r.evidence!.commitments[i].tFrom -= 1), stayed)), /signature/, `batch ${i}`);
});

test("a proof claiming time outside the phone's batch is refused", async () => {
  // The batch covers T0 to T0 + 300: the phone never committed to readings before or after.
  for (const window of [{ tStart: T0 - 100, tEnd: T0 - 1 }, { tStart: T0 + 301, tEnd: T0 + 400 }]) {
    assert.match(await refusal(await signedAgain(window)), /outside its batch/);
  }
});

test("a proof that doesn't verify is refused", async () => {
  assert.match(await refusal(tampered((r) => void (r.proofs![0].proof = forgery.proofs[0].proof))), /doesn't verify/);
});

test("a server can't answer for the phone: a valid proof from made-up readings is refused", async () => {
  const { proofs, publicKey, commitment } = forgery;
  const asForger = tampered((r) => {
    r.proofs = proofs;
    r.evidence = { ...r.evidence!, publicKey, commitments: [commitment] };
  });
  assert.match(await refusal(asForger), /isn't this phone's/);
  // Presenting the made-up batch under the phone's own key fails on the signature.
  const underPhonesKey = tampered((r) => {
    r.proofs = proofs;
    r.evidence = { ...r.evidence!, commitments: [{ ...commitment, deviceId: honest.deviceId }] };
  });
  assert.match(await refusal(underPhonesKey), /signature/);
});

test("garbage in the evidence is refused, not thrown", async () => {
  assert.match(await refusal(tampered((r) => void (r.evidence!.publicKey = "not a key"))), /./);
  assert.match(await refusal(tampered((r) => void (r.evidence!.stepUp = { junk: true } as never), steppedUp)), /./);
});

// ---------------- the assurance ----------------

test("honest answers through the gate pass: a step-up, a denial for a jump, a denial by taint", async () => {
  for (const result of [steppedUp, jumped, tainted]) {
    assert.deepEqual(await check(result), { valid: true }, `${result.state} ${result.assurance?.level}`);
  }
});

test("an answer without the gate's assurance has nothing to check it against", async () => {
  assert.match(await refusal(tampered((r) => void (r.assurance = null))), /assurance/);
});

test("the server's rating must be what the phone's own signed counts give", async () => {
  const wrong: ((r: ResultJson) => void)[] = [
    (r) => void (r.assurance!.score = 90),
    (r) => void (r.assurance!.level = "medium"),
    (r) => void (r.assurance!.findings = ["gaps"]),
    (r) => void (r.assurance!.gate = "step-up"),
  ];
  for (const change of wrong) assert.match(await refusal(tampered(change)), /rating/);
});

test("the counts are the phone's own: a server that rewrites them breaks the phone's signature", async () => {
  const cleanedUp = tampered((r) => {
    r.evidence!.commitments[0].integrity.jumps = 0;
    Object.assign(r.assurance!, { score: 100, level: "high", findings: [], gate: "proceed" });
    r.state = "proved";
  }, jumped);
  assert.match(await refusal(cleanedUp), /signature/);
});

test("a server can't pass off evidence the gate should have denied as PROVED", async () => {
  // The phone's counts show a jump: rated LOW, whatever the server writes.
  assert.match(await refusal(tampered((r) => void (r.state = "proved"), jumped)), /should have been denied/);
  const relabelled = tampered((r) => {
    r.state = "proved";
    Object.assign(r.assurance!, { score: 100, level: "high", findings: [], gate: "proceed" });
  }, jumped);
  assert.match(await refusal(relabelled), /rating/);
  // Tainted: dropping the blame changes the verdict the evidence supports, not the evidence.
  assert.match(await refusal(tampered((r) => void (r.state = "proved"), tainted)), /should have been denied/);
});

test("a server can't deny an answer whose evidence passes the gate", async () => {
  assert.match(await refusal(tampered((r) => void (r.state = "denied"))), /should have been accepted/);
  assert.match(await refusal(tampered((r) => void (r.state = "denied"), steppedUp)), /should have been accepted/);
});

test("a step-up must be a batch this phone signed, recorded after the question, and rated HIGH", async () => {
  const notBacked: ((r: ResultJson) => void)[] = [
    (r) => void (r.evidence!.stepUp = null),
    (r) => void (r.evidence!.stepUp!.tFrom -= 1), // no longer what the phone signed
    (r) => void (r.assurance!.stepUp!.tFrom -= 1), // no longer the batch in the evidence
    (r) => void (r.assurance!.stepUp!.tTo += 1),
    (r) => void (r.assurance!.stepUp!.level = "medium"),
    (r) => void (r.evidence!.stepUp!.integrity.simulated = 1), // still rated HIGH, but not what the phone signed
    (r) => void (r.evidence!.stepUp = r.evidence!.commitments[0]), // the proof's own batch
  ];
  for (const change of notBacked) assert.match(await refusal(tampered(change, steppedUp)), /step-up/);
  // Asked later than the fresh fix was taken.
  const askedLater = await signedAgain({ issuedAt: steppedUp.assurance!.stepUp!.tFrom + 1 }, steppedUp);
  assert.match(await refusal(askedLater), /should have been denied/);
  assert.match(await refusal(tampered((r) => void (r.assurance!.stepUp = null), steppedUp)), /should have been denied/);
});

test("a denial blamed on another batch must point to one this phone signed, rated LOW, within an hour", async () => {
  const blame = (batch: SignedCommitment, level: "low" | "high") => (r: ResultJson) => {
    r.evidence!.taintedBy = batch;
    r.assurance!.taintedBy = { root: batch.root, tFrom: batch.tFrom, tTo: batch.tTo, level };
  };
  const notBacked: ((r: ResultJson) => void)[] = [
    (r) => void (r.evidence!.taintedBy = null),
    (r) => void (r.evidence!.taintedBy!.tTo += 1),
    (r) => void (r.assurance!.taintedBy!.tTo += 1),
    (r) => void (r.evidence!.taintedBy!.integrity.simulated = 1), // still rated LOW, but not what the phone signed
    (r) => void (r.assurance!.taintedBy!.root = r.evidence!.commitments[0].root),
    blame(elsewhere.clean, "low"), // the phone's counts rate it HIGH
    blame(elsewhere.clean, "high"), // honestly labelled, but a HIGH batch taints nothing
    blame(forgery.commitment, "high"), // not this phone's
  ];
  for (const change of notBacked) assert.match(await refusal(tampered(change, tainted)), /blamed/);
  assert.match(await refusal(tampered(blame(elsewhere.far, "low"), tainted)), /more than an hour/);
});

// ---------------- the site code ----------------

test("an answer about a zone with a site key passes with the code the phone scanned there, or denied without one", async () => {
  assert.deepEqual(await check(scanned), { valid: true });
  assert.deepEqual(await check(unscanned), { valid: true }, "that no code came is the server's word");
});

test("a site code must be one the site made, in the time asked about, and sealed by this phone", async () => {
  const otherSite = await makeSiteCode(await createDeviceKeys(), "hall", T0 + 200);
  const notBacked: ((r: ResultJson) => void)[] = [
    (r) => void (r.evidence!.site = null),
    (r) => void (r.evidence!.site!.code.slot += 1),
    (r) => void (r.evidence!.site!.code.code = otherSite.code),
    (r) => void (r.evidence!.site!.code.salt = "A".repeat(22)),
    (r) => void (r.evidence!.site!.commitment = stayed.evidence!.commitments.find((c) => c.root !== r.evidence!.site!.commitment.root)!),
    (r) => void (r.evidence!.site!.commitment.witness = honest.evidence!.commitments[0].witness), // no longer what the phone signed
    (r) => void (r.evidence!.site!.commitment.deviceId = honest.deviceId),
  ];
  for (const [i, change] of notBacked.entries()) assert.match(await refusal(tampered(change, scanned)), /site code/, `change ${i}`);
  const earlier = await signedAgain({ tEnd: T0 + 150 }, scanned); // asked about a time before the code
  assert.match(await refusal(earlier), /site code|doesn't verify|outside its batch/);
});

test("a server can't wave through an answer that needs a site code, or ask for one that doesn't", async () => {
  const dropped = tampered((r) => {
    r.assurance!.site = null;
    r.state = "proved";
  }, unscanned);
  assert.match(await refusal(dropped), /site code/);
  assert.match(await refusal(tampered((r) => void (r.state = "proved"), unscanned)), /should have been denied/);
  const invented = tampered((r) => {
    r.assurance!.site = "missing";
    r.state = "denied";
  });
  assert.match(await refusal(invented), /site code/);
  // The site's key is the one in the signed rules, whatever the server says.
  const rekeyed = ZONES.map((z) => (z === HALL ? { ...HALL, siteKey: desk.publicKey } : z));
  assert.match(await refusal(scanned, rekeyed), /site code/);
});

// ---------------- receipts ----------------

const receipt = (result = honest, edition = rules): Receipt => receiptFor(result, edition, T0 + 900);
const reason = async (r: Receipt) => {
  const verdict = await checkReceipt(r, verify);
  return verdict.valid ? "valid" : verdict.reason;
};
// The rules with a change, properly signed by the authorizer.
const reissued = async (change: (r: Registry) => void): Promise<EditionJson> => {
  const registry = structuredClone(rules.registry);
  change(registry);
  return { authorizer: rules.authorizer, registry: await signRegistry(authorizer, registry) };
};

test("a receipt can be checked by anybody, with nothing but the file", async () => {
  for (const result of [honest, away, unscanned]) {
    const file = JSON.stringify(receipt(result));
    const read = readReceipt(file)!;
    const verdict = await checkReceipt(read, verify);
    assert.ok(verdict.valid);
    assert.deepEqual([read.result.state, read.made], [result.state, T0 + 900]);
    assert.equal(verdict.authorizer, authorizer.publicKey);
    assert.equal(verdict.verifier.verifierId, "site-a-security");
    assert.deepEqual(verdict.zone, ZONES.find((z) => z.radiusMetres === result.answeredZone!.radiusMetres));
  }
});

test("a receipt can hold the log's part, which shows the phone's batch was there before the question", async () => {
  const file = JSON.stringify(receiptFor(honest, rules, T0 + 900, onRecord));
  const verdict = await checkReceipt(readReceipt(file)!, verify);
  assert.ok(verdict.valid);
  assert.deepEqual(verdict.head, onRecord.head);
  const without = await checkReceipt(receipt(), verify);
  assert.ok(without.valid && without.head === null, "one without it shows everything but that");
  const withLog = (log: LoggedJson, edition = rules) => reason({ ...receipt(honest, edition), log });
  const other = (await makeLogKey()).publicKey;
  assert.match(await withLog({ ...onRecord, batches: [], places: [] }), /isn't on record/);
  assert.match(await withLog({ ...onRecord, answer: { ...onRecord.answer, time: 0 } }), /isn't in the log/);
  assert.match(await withLog(onRecord, await reissued((r) => void (r.logKey = other))), /signature on the server's log/);
  assert.match(await withLog(onRecord, await reissued((r) => delete r.logKey)), /don't name the key/);
  assert.match(await reason({ ...receipt(away), log: onRecord }), /the question/, "another answer's");
});

test("a receipt counts only under rules the authorizer signed, the very ones it was judged by", async () => {
  const renamed = structuredClone(rules);
  renamed.registry.zones[0].name = "Somewhere else";
  assert.match(await reason(receipt(honest, renamed)), /admin's signature/);
  const stranger = await createDeviceKeys();
  assert.match(await reason(receipt(honest, { ...rules, authorizer: stranger.publicKey })), /admin's signature/);
  assert.match(await reason(receipt(honest, await reissued((r) => void (r.version += 1)))), /another edition/);
});

test("a receipt counts only if those rules let the verifier ask, for that, at that time", async () => {
  assert.match(await reason(receipt(honest, await reissued((r) => void (r.verifiers = [])))), /doesn't list the verifier/);
  assert.match(await reason(receipt(honest, await reissued((r) => void (r.verifiers[0].expiresAt = honest.issuedAt)))), /doesn't list the verifier/);
  assert.match(await reason(receipt(honest, await reissued((r) => void (r.verifiers[0].purposes = ["Something else"])))), /for that purpose/);
  const stranger = await createDeviceKeys();
  assert.match(await reason(receipt(honest, await reissued((r) => void (r.verifiers[0].publicKey = stranger.publicKey)))), /verifier's signature/);
});

test("the check command reads a receipt on its own, without a server or a database", async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-receipt-"));
  const check = (text: string) => {
    const file = path.join(folder, "receipt.json");
    writeFileSync(file, text);
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/check.ts", file], { cwd: ROOT, encoding: "utf8" });
    return { status, said: stdout + stderr };
  };
  try {
    const good = check(JSON.stringify(receipt()));
    assert.equal(good.status, 0, good.said);
    assert.match(good.said, /It holds[\s\S]*site-a-security[\s\S]*inside Site A[\s\S]*doesn't hold the log's part/);
    assert.ok(good.said.includes(await fingerprint(rules.authorizer)));
    const logged = check(JSON.stringify(receiptFor(honest, rules, T0 + 900, onRecord)));
    assert.equal(logged.status, 0, logged.said);
    assert.match(logged.said, new RegExp(`on record before the question[\\s\\S]*entry ${onRecord.question.seq} `));
    assert.ok(logged.said.includes(await fingerprint(rules.registry.logKey!)));
    const denied = check(JSON.stringify(receipt(unscanned)));
    assert.equal(denied.status, 0, denied.said);
    assert.match(denied.said, /Denied/);
    const bad = check(JSON.stringify(receipt(tampered((r) => void (r.answeredZone = bareShape(BANDRA))))));
    assert.equal(bad.status, 1);
    assert.match(bad.said, /It doesn't hold[\s\S]*doesn't contain/);
    assert.equal(check("{}").status, 2);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a receipt with a changed answer is refused, and a file that isn't one isn't read", async () => {
  assert.match(await reason(receipt(tampered((r) => void (r.purpose = "Something else")))), /for that purpose|verifier's signature/);
  assert.match(await reason(receipt(tampered((r) => void (r.state = "denied")))), /should have been accepted/);
  assert.match(await reason(receipt(tampered((r) => void (r.answeredZone = bareShape(BANDRA))))), /doesn't contain/);
  for (const file of ["", "{}", "[]", "null", '"text"', JSON.stringify({ ...receipt(), format: "something/else" }), JSON.stringify({ ...receipt(), result: null })]) {
    assert.equal(readReceipt(file), undefined, file.slice(0, 40));
  }
  assert.match(await reason({ ...receipt(), edition: { authorizer: "x", registry: { zones: 5 } } } as unknown as Receipt), /admin's signature/);
});
