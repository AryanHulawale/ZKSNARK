// How an answer leaves the phone: QueryGuard's record is saved before anything is sent,
// so whatever goes wrong on the way, it never misses an answer somebody received.

import { test } from "node:test";
import assert from "node:assert/strict";
import { answerQuestion, type Answering, type Receipt } from "../packages/core/src/answering.ts";
import { createDeviceKeys, verifySignature } from "../packages/core/src/device.ts";
import { zoneFor, type Shape } from "../packages/core/src/geo.ts";
import { QueryGuard } from "../packages/core/src/guard.ts";
import { declineMessage, type PhoneResponse, type Query } from "../packages/core/src/protocol.ts";
import { ProverDevice, type Prove } from "../packages/core/src/prover.ts";
import { DEFAULT_POLICY, signRegistry, type Policy, type RegisteredZone } from "../packages/core/src/registry.ts";
import { DAY, NORTH, questionFrom, SITE, T0 } from "./helpers.ts";

const COLABA: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 };
const ELSEWHERE = { lat: 19.2, lon: 72.9, radiusMetres: 100 };
const NOW = T0 + 400;

// The proof's own contents don't matter here: nothing below checks it.
const stubProve: Prove = async () => ({
  proof: { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["5", "6", "1"], protocol: "groth16", curve: "bn128" },
});

// A phone that was in the site for five minutes, with a sealed batch the server took, whose
// owner lets the site's desk ask. `send` records what leaves the phone and plays the server.
async function world(options: { policy?: Partial<Policy>; accuracy?: number } = {}) {
  const [authorizer, keys] = [await createDeviceKeys(), await createDeviceKeys()];
  const proved: Parameters<Prove>[0][] = []; // what each proof was made from
  const phone = new ProverDevice(await createDeviceKeys(), (input) => (proved.push(input), stubProve(input)));
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat, SITE.lon, t, { accuracy: options.accuracy ?? 8 });
  phone.accepted((await phone.closeBatch()).root, 1);
  const guard = new QueryGuard(phone.deviceId);
  const credential = { verifierId: "desk", name: "Desk", organisation: "Site A", purposes: ["Attendance"], publicKey: keys.publicKey, expiresAt: T0 + DAY };
  const policy = { ...DEFAULT_POLICY, ...options.policy };
  assert.equal(
    await guard.learn(authorizer.publicKey, await signRegistry(authorizer, { version: 1, issuedAt: T0, policy, zones: [SITE, COLABA], verifiers: [credential] })),
    "adopted",
  );
  guard.consent("desk", true, T0);

  const sent: PhoneResponse[] = [];
  const events: string[] = [];
  let saved = "";
  const w = {
    phone,
    guard,
    proved,
    sent,
    events,
    savedGuard: () => new QueryGuard(phone.deviceId, JSON.parse(saved)),
    reply: async (_r: PhoneResponse): Promise<Receipt> => ({ state: "proved" }),
    ask: (about: Parameters<typeof questionFrom>[3] = {}) => questionFrom({ verifierId: "desk", keys }, phone.deviceId, NOW, about),
    answer: (query: Query, change: Partial<Answering> = {}) =>
      answerQuestion({
        phone,
        guard,
        query,
        now: () => NOW,
        stepUp: async () => void events.push("step-up"),
        save: async () => {
          events.push("save");
          saved = JSON.stringify(guard.state);
        },
        send: async (response) => {
          events.push(`send ${response.kind}`);
          sent.push(response);
          return w.reply(response);
        },
        onStep: (step) => void events.push(step),
        ...change,
      }),
  };
  return w;
}

test("an answer is in the saved record before it is sent", async () => {
  const w = await world();
  const query = await w.ask();
  let recordAtSending: QueryGuard | undefined;
  w.reply = async () => {
    recordAtSending = w.savedGuard();
    return { state: "proved" };
  };
  const outcome = await w.answer(query);
  assert.deepEqual([outcome.sent?.kind, outcome.receipt], ["proof", { state: "proved" }]);
  assert.deepEqual(w.events, ["proving", "save", "sending", "send proof", "save"]);
  assert.equal(recordAtSending!.usage("Site A", NOW).used, 1);
  assert.ok(recordAtSending!.placing("Site A") < Number.POSITIVE_INFINITY, "the yes was on record already");
  assert.deepEqual(await w.savedGuard().rule(query, NOW), { action: "ignore", reason: "repeated" }, "and the question is finished with");
});

test("an answer that doesn't get through goes out again as the same ruling, and counts once", async () => {
  const w = await world();
  const query = await w.ask();
  w.reply = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(w.answer(query), /fetch failed/);
  assert.equal(w.savedGuard().usage("Site A", NOW).used, 1, "somebody may have received it");
  w.reply = async () => ({ state: "proved" });
  assert.equal((await w.answer(query)).sent?.kind, "proof");
  assert.equal(w.guard.usage("Site A", NOW).used, 1);
  assert.equal((await w.answer(query)).sent, undefined, "and never a third time");
  assert.equal(w.sent.length, 2);
});

test("a proof the server won't take is followed by no proof, and both are on record", async () => {
  const w = await world();
  w.reply = async (r) => (r.kind === "proof" ? { reason: "committed-after-query" } : { state: "no-proof" });
  const query = await w.ask();
  const outcome = await w.answer(query);
  assert.deepEqual(w.sent.map((r) => r.kind), ["proof", "decline"]);
  assert.deepEqual([outcome.sent?.kind, outcome.receipt], ["decline", { state: "no-proof" }]);
  assert.equal(outcome.refused, "committed-after-query", "so the owner can be told why");
  assert.deepEqual([outcome.lost, w.phone.state.batches.length], [[], 1], "the batch can still answer other questions");
  assert.deepEqual(w.guard.state.told.map(({ yes, no }) => [yes, no]), [[true, true]]);
  assert.equal(w.guard.usage("Site A", NOW).used, 1);
});

// `n` more batches from the site, a minute each, all taken by the server.
async function stayOn(w: Awaited<ReturnType<typeof world>>, n: number) {
  for (let k = 0; k < n; k += 1) {
    w.phone.record(SITE.lat, SITE.lon, T0 + 310 + 10 * k, { accuracy: 8 });
    w.phone.accepted((await w.phone.closeBatch()).root, 2 + k);
  }
}
const rootsHeld = (w: Awaited<ReturnType<typeof world>>) => w.phone.state.batches.map((b) => b.tree.root.toString());

test("a batch the server has lost is forgotten, and the answer is proved from another", async () => {
  const w = await world();
  await stayOn(w, 1);
  const query = await w.ask({ tStart: T0, tEnd: NOW });
  const lost = w.phone.plan(query, SITE)!.parts[0].root;
  w.reply = async (r) => (r.kind === "proof" && r.proofs[0].root === lost ? { reason: "unknown-commitment", root: lost } : { state: "proved" });
  const outcome = await w.answer(query);
  assert.deepEqual([w.sent.map((r) => r.kind), outcome.receipt, outcome.refused], [["proof", "proof"], { state: "proved" }, undefined]);
  assert.deepEqual(outcome.lost, [lost], "so the phone can save that, and tell its owner");
  assert.ok(outcome.sent?.kind === "proof" && outcome.sent.proofs[0].root !== lost);
  assert.deepEqual(rootsHeld(w), [outcome.sent.proofs[0].root]);
  assert.equal(w.guard.usage("Site A", NOW).used, 1);
});

test("of an answer with several proofs, only the batch the server names is forgotten", async () => {
  const w = await world();
  await stayOn(w, 3); // batches at T0 + 310, 320 and 330
  const query = await w.ask({ tStart: T0 + 241, tEnd: T0 + 360, parts: 2 }); // the first batch can prove only the first part
  const [first, second] = w.phone.plan(query, SITE)!.parts.map((p) => p.root);
  w.reply = async (r) => (r.kind === "proof" && r.proofs[1].root === second ? { reason: "unknown-commitment", root: second } : { state: "proved" });
  const outcome = await w.answer(query);
  assert.ok(outcome.sent?.kind === "proof" && outcome.sent.proofs.length === 2);
  assert.deepEqual([outcome.lost, outcome.sent.proofs[0].root], [[second], first]);
  assert.ok(!rootsHeld(w).includes(second) && rootsHeld(w).includes(first));
  w.reply = async (r) => (r.kind === "proof" ? { reason: "unknown-commitment", root: "42" } : { state: "no-proof" });
  assert.deepEqual((await w.answer(await w.ask())).lost, [], "a batch that wasn't in the answer isn't lost");
});

test("the batch used instead gets its own step-up if the gate will want one", async () => {
  const w = await world({ accuracy: 80 }); // the first batch is rated MEDIUM
  await stayOn(w, 1); // the second is rated HIGH, so it is planned first
  const query = await w.ask({ tStart: T0, tEnd: NOW });
  assert.equal(w.phone.plan(query, SITE)!.gate, "proceed");
  const [lost] = rootsHeld(w).slice(-1);
  w.reply = async (r) => (r.kind === "proof" && r.proofs[0].root === lost ? { reason: "unknown-commitment", root: lost } : { state: "proved" });
  const outcome = await w.answer(query, { stepUp: async () => "12345" });
  assert.ok(outcome.sent?.kind === "proof");
  assert.deepEqual([outcome.sent.stepUp, outcome.stepUp], ["12345", "12345"]);
});

test("one fresh fix backs every proof for the question", async () => {
  const w = await world({ accuracy: 80 }); // rated MEDIUM
  w.phone.record(SITE.lat, SITE.lon, T0 + 310, { accuracy: 80 }); // and so is this one
  w.phone.accepted((await w.phone.closeBatch()).root, 2);
  w.reply = async (r) => (w.sent.length === 1 && r.kind === "proof" ? { reason: "unknown-commitment", root: r.proofs[0].root } : { state: "proved" });
  let fixes = 0;
  await w.answer(await w.ask({ tStart: T0, tEnd: NOW }), { stepUp: async () => `${(fixes += 1)}` });
  assert.deepEqual(w.sent.map((r) => r.kind === "proof" && r.stepUp), ["1", "1"]);
  assert.equal(fixes, 1);
});

test("a server that says it has lost every batch gets three proofs, then no proof", async () => {
  const w = await world();
  await stayOn(w, 4);
  w.reply = async (r) => (r.kind === "proof" ? { reason: "unknown-commitment", root: r.proofs[0].root } : { state: "no-proof" });
  const outcome = await w.answer(await w.ask({ tStart: T0, tEnd: NOW }));
  assert.deepEqual(w.sent.map((r) => r.kind), ["proof", "proof", "proof", "decline"]);
  assert.deepEqual([outcome.receipt, outcome.refused, outcome.lost?.length], [{ state: "no-proof" }, "unknown-commitment", 3]);
  assert.equal(rootsHeld(w).length, 2, "each batch the server said it had lost is gone");
});

test("a question the server has already closed isn't answered again", async () => {
  const w = await world();
  w.reply = async () => ({ reason: "expired" });
  const query = await w.ask({ zone: COLABA, tStart: T0 - 900, tEnd: T0 - 600 }); // before the phone's readings
  assert.deepEqual((await w.answer(query)).receipt, { reason: "expired" });
  assert.equal((await w.answer(query)).sent, undefined);
  assert.deepEqual(w.sent.map((r) => r.kind), ["decline"]);
});

test("QueryGuard's refusal is sent whether the owner said yes or no, and tells nothing about where the phone was", async () => {
  for (const decline of [false, true]) {
    const w = await world();
    w.reply = async () => ({ state: "refused" });
    const outcome = await w.answer(await w.ask({ zone: ELSEWHERE }), { decline });
    assert.ok(outcome.sent?.kind === "refuse" && outcome.sent.reason === "no-zone");
    assert.deepEqual(w.guard.state.told, []);
    assert.equal(w.guard.usage("Site A", NOW).used, 1, "it was still a question");
  }
});

test("where refusals are uniform, a refusal goes out as an ordinary decline", async () => {
  const w = await world({ policy: { refusals: "uniform" } });
  const query = await w.ask({ zone: ELSEWHERE });
  const { sent } = await w.answer(query);
  assert.deepEqual(Object.keys(sent!).sort(), ["kind", "queryId", "signature"]);
  assert.equal(sent!.kind, "decline");
  assert.ok(await verifySignature(w.phone.publicKey, declineMessage(query.queryId), sent!.signature));
  assert.deepEqual(w.guard.state.told, [], "it didn't say the phone was elsewhere");
});

test("an answer kept back because of others goes out like that of a phone that wasn't there", async () => {
  const w = await world({ policy: { pooledMetres: 100 } });
  // Another organisation has been told about a zone that all but covers this one.
  const beside: Shape = { lat: SITE.lat, lon: SITE.lon + 0.001, radiusMetres: 150 };
  w.guard.state.told.push({ organisation: "Rival", zone: beside, yes: true, no: false });
  w.reply = async () => ({ state: "no-proof" });
  const query = await w.ask();
  assert.ok(w.phone.canProve(query, SITE));
  const outcome = await w.answer(query);
  assert.deepEqual([outcome.ruling.action, outcome.sent?.kind], ["withhold", "decline"]);
  assert.deepEqual([w.events, w.proved.length], [["save", "sending", "send decline", "save"], 0], "no proof was even tried");
  const elsewhere = await world();
  await elsewhere.answer(await elsewhere.ask({ zone: COLABA, tStart: T0 - 900, tEnd: T0 - 600 }));
  assert.deepEqual(elsewhere.events, w.events, "step for step the same");
  assert.deepEqual(Object.keys(elsewhere.sent[0]), Object.keys(w.sent[0]));
});

test("a question QueryGuard ignores sends nothing and leaves no trace", async () => {
  const w = await world();
  w.guard.consent("desk", false, NOW);
  const outcome = await w.answer(await w.ask());
  assert.deepEqual([outcome.ruling, outcome.sent], [{ action: "ignore", reason: "not-allowed" }, undefined]);
  assert.deepEqual([w.events, w.guard.state.handled], [[], []]);
});

test("the owner's no sends no proof, though the phone could prove it", async () => {
  const w = await world();
  const query = await w.ask();
  assert.ok(w.phone.canProve(query, SITE));
  assert.equal((await w.answer(query, { decline: true })).sent?.kind, "decline");
  assert.deepEqual(w.guard.state.told.map(({ yes, no }) => [yes, no]), [[false, true]]);
});

test("the owner's yes covers only the answer they were shown", async () => {
  const w = await world();
  const query = await w.ask({ zone: { ...SITE, radiusMetres: 40 } });
  const shown = await w.guard.rule(query, NOW);
  assert.ok(shown.action === "coarsen" && shown.zone.zoneId === "site-a");
  // Meanwhile another answer goes out, and this one would now have to be about Colaba.
  await w.answer(await w.ask({ zone: { ...COLABA, lat: COLABA.lat + 0.001 }, tStart: T0 - 900, tEnd: T0 - 600 }));
  w.guard.record(await w.ask(), { action: "allow", organisation: "Site A", zone: { ...SITE, lat: SITE.lat + 60 * NORTH } }, NOW, "yes");
  const before = w.sent.length;
  const outcome = await w.answer(query, { agreed: shown });
  assert.notDeepEqual(outcome.ruling, shown);
  assert.equal(outcome.sent, undefined);
  assert.equal(w.sent.length, before);
  assert.ok((await w.answer(query, { agreed: outcome.ruling })).sent, "shown the new ruling, they can agree to it");
});

test("a widened question is planned and proved for the wider zone, never for the circle asked about", async () => {
  const w = await world({ accuracy: 80 }); // rated MEDIUM, so the plan matters
  const circle = { ...SITE, lat: SITE.lat - 400 * NORTH, radiusMetres: 40 }; // inside Colaba, but the phone isn't in it
  const outcome = await w.answer(await w.ask({ zone: circle }), { stepUp: async () => "12345" });
  assert.ok(outcome.ruling.action === "coarsen" && outcome.sent?.kind === "proof");
  assert.deepEqual([outcome.sent.zoneId, outcome.sent.stepUp], ["colaba", "12345"]);
  const { cLat, cLon, r } = zoneFor(COLABA);
  assert.deepEqual(w.proved.map((p) => [p.cLat, p.cLon, p.r]), [[`${cLat}`, `${cLon}`, `${r}`]]);
});

test("when the gate will want a fresh fix, it is sealed first and the proof names it", async () => {
  const w = await world({ accuracy: 80 }); // coarse fixes, rated MEDIUM
  const outcome = await w.answer(await w.ask(), {
    stepUp: async () => {
      w.events.push("step-up");
      return "12345";
    },
  });
  assert.ok(outcome.sent?.kind === "proof");
  assert.deepEqual([outcome.sent.stepUp, outcome.stepUp], ["12345", "12345"]);
  assert.deepEqual(w.events.slice(0, 3), ["stepping-up", "step-up", "proving"]);
  const without = await w.answer(await w.ask({ tStart: T0 + 61 }));
  assert.ok(without.sent?.kind === "proof" && without.sent.stepUp === undefined, "no fresh fix to be had: the proof goes without");
});
