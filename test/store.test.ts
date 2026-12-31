import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { toBase64url } from "../packages/core/src/bytes.ts";
import { auditText, verifyAudit, type AuditEntry } from "../packages/core/src/audit.ts";
import { isContinued, isIncluded, leafHash } from "../packages/core/src/hashTree.ts";
import { batchHash } from "../packages/core/src/log.ts";
import { leafOf, textHash, treeOver } from "../packages/core/src/logbook.ts";
import { DEFAULT_POLICY, type SignedRegistry } from "../packages/core/src/registry.ts";
import { openStore, SqliteStore, type NewHeadcount, type NewVerifier } from "../packages/core/src/store.ts";
import type { Query } from "../packages/core/src/protocol.ts";
import { entryText } from "../apps/web/src/shared/auditText.ts";
import { areaText, clock, dayClock, shortId } from "../apps/web/src/shared/format.ts";

const DAY = 24 * 3600;
const clean = { readings: 11, simulated: 0, jumps: 0, glides: 0, coarse: 0, tooPrecise: 0, gaps: 0, clockOff: false };
const batchA = { deviceId: "dev-a", root: "111", tFrom: 100, tTo: 200, integrity: clean, witness: "witness-a", signature: "sig-a" };
const siteA: NewVerifier = { verifierId: "site-a-security", name: "Site A security desk", organisation: "Site A", createdAt: 50 };
const siteB: NewVerifier = { verifierId: "site-b-gate", name: "Site B gate", organisation: "Site B", createdAt: 60 };
const noKey = { publicKey: null, keyAt: null, closedAt: null };
const grantA = { deviceId: "dev-a", verifierId: "site-a-security", granted: true, time: 100, signature: "consent-1" };
const limit = { organisation: "Site A", budget: 100 };
const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };
const proofs = [{ root: "111", proof }, { root: "222", proof }];
const zone = { zoneId: "site-a", name: "Site A", lat: 18.922, lon: 72.835, radiusMetres: 100, siteKey: "site-key" };
const high = { score: 100, level: "high" as const, findings: [], gate: "proceed" as const, taintedBy: null, stepUp: null, site: null };

function question(overrides: Partial<Query> = {}): Query {
  return {
    queryId: "q-1",
    verifierId: "site-a-security",
    deviceId: "dev-a",
    zone: { lat: 18.922, lon: 72.835, radiusMetres: 100 },
    side: "inside",
    parts: 1,
    purpose: "Attendance",
    tStart: 120,
    tEnd: 180,
    nonce: 98_765_432_109_876_543_210_987_654_321n,
    issuedAt: 250,
    expiresAt: 850,
    signature: "sig-q",
    ...overrides,
  };
}

function edition(version: number, change: Partial<SignedRegistry> = {}): SignedRegistry {
  return { version, issuedAt: 10, policy: DEFAULT_POLICY, zones: [zone], verifiers: [], signature: `sig-r${version}`, ...change };
}

// A phone that lets site A ask about it.
async function ready() {
  const store = new SqliteStore();
  await store.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
  await store.addVerifier(siteA, "hash-a");
  await store.setConsent(grantA, 100);
  return store;
}

const ask = async (store: SqliteStore, overrides: Partial<Query> = {}, now = 250) =>
  assert.equal(await store.addQuery(question(overrides), limit, now), "ok");

test("a device is stored once and found by its id", async () => {
  const store = await ready();
  await store.addDevice({ deviceId: "dev-a", publicKey: "pk-a" }); // registering again is harmless
  assert.deepEqual(await store.device("dev-a"), { deviceId: "dev-a", publicKey: "pk-a", lastTo: null });
  assert.equal(await store.device("dev-b"), undefined);
});

// ---------------- batches ----------------

test("batches and questions share one sequence, so their order is exact", async () => {
  const store = await ready();
  assert.deepEqual(await store.appendCommitment(batchA, 210), { seq: 1 }); // the number it was given
  await ask(store);
  const c = await store.commitment("dev-a", "111");
  const q = await store.query("q-1");
  assert.ok(c && q && c.seq < q.seq, `batch seq ${c?.seq} should be before question seq ${q?.seq}`);
  assert.deepEqual({ ...c, seq: 0 }, { ...batchA, seq: 0, receivedAt: 210 });
});

test("accepting a batch moves the device's history forward", async () => {
  const store = await ready();
  await store.appendCommitment(batchA, 210);
  assert.equal((await store.device("dev-a"))?.lastTo, 200);
});

test("a batch that doesn't start after the device's previous batch is refused and not stored", async () => {
  const store = await ready();
  await store.appendCommitment(batchA, 210);
  assert.equal(await store.appendCommitment({ ...batchA, root: "222", tFrom: 200, tTo: 260 }, 270), "overlaps");
  assert.equal(await store.commitment("dev-a", "222"), undefined);
  assert.equal((await store.device("dev-a"))?.lastTo, 200);
});

test("the same root can't be stored twice for a device, even for a later span", async () => {
  const store = await ready();
  await store.appendCommitment(batchA, 210);
  assert.equal(await store.appendCommitment({ ...batchA, tFrom: 300, tTo: 400 }, 410), "duplicate");
  assert.deepEqual((await store.commitment("dev-a", "111"))?.tTo, 200);
  assert.equal((await store.device("dev-a"))?.lastTo, 200);
});

test("the batches whose time overlaps a range come back oldest first, the counts included", async () => {
  const store = await ready();
  await store.addDevice({ deviceId: "dev-b", publicKey: "pk-b" });
  const batchB = { ...batchA, root: "222", tFrom: 300, tTo: 400, integrity: { ...clean, jumps: 1 } };
  const batchC = { ...batchA, root: "333", tFrom: 500, tTo: 600 };
  for (const [batch, at] of [[batchA, 210], [batchB, 410], [batchC, 610]] as const) await store.appendCommitment(batch, at);
  await store.appendCommitment({ ...batchB, deviceId: "dev-b" }, 410);
  const roots = async (from: number, to: number) => (await store.commitmentsOverlapping("dev-a", from, to)).map((c) => c.root);
  assert.deepEqual(await roots(0, 1000), ["111", "222", "333"]);
  assert.deepEqual(await roots(200, 300), ["111", "222"]); // touching counts
  assert.deepEqual(await roots(201, 299), []);
  assert.deepEqual(await roots(450, 450), []);
  assert.deepEqual(await roots(350, 350), ["222"]);
  const [b] = await store.commitmentsOverlapping("dev-a", 350, 350);
  assert.deepEqual({ ...b, seq: 0 }, { ...batchB, seq: 0, receivedAt: 410 });
});

// ---------------- questions ----------------

test("a question comes back exactly as stored, its big number and its signature included", async () => {
  const store = await ready();
  await ask(store);
  const { seq, state, asked: askedIn, ended, ...rest } = (await store.query("q-1"))!;
  assert.equal(typeof seq, "number");
  const entry = (await store.audit()).at(-1)!;
  assert.deepEqual([state, askedIn, ended], ["waiting", { seq: entry.seq, hash: entry.hash }, null]);
  assert.deepEqual(rest, {
    ...question(),
    organisation: "Site A",
    answeredAt: null,
    answeredZone: null,
    refusal: null,
    proofs: null,
    assurance: null,
    site: null,
    edition: null,
  });
  const corners = [{ lat: 18.92, lon: 72.83 }, { lat: 18.92, lon: 72.84 }, { lat: 18.93, lon: 72.835 }];
  const other = { queryId: "q-2", zone: { ...question().zone, corners }, side: "outside", parts: 3, purpose: "Home visit" } as const;
  await ask(store, { ...other, zone: { ...other.zone, corners: [...corners] } });
  const { zone: asked, side, parts, purpose } = (await store.query("q-2"))!;
  assert.deepEqual({ queryId: "q-2", zone: asked, side, parts, purpose }, other);
});

test("a question is stored only while the phone lets its verifier ask, and only once", async () => {
  const store = await ready();
  await store.addVerifier(siteB, "hash-b");
  assert.equal(await store.addQuery(question({ verifierId: "site-b-gate" }), limit, 250), "not-allowed");
  assert.equal(await store.addQuery(question({ deviceId: "no-such-phone" }), limit, 250), "not-allowed");
  assert.equal(await store.query("q-1"), undefined);
  await ask(store);
  assert.equal(await store.addQuery(question(), limit, 251), "repeated");
  await store.setConsent({ ...grantA, granted: false, time: 300, signature: "consent-2" }, 300);
  assert.equal(await store.addQuery(question({ queryId: "q-2" }), limit, 301), "not-allowed");
});

test("a waiting question can be closed once; a second close is refused", async () => {
  const store = await ready();
  await ask(store);
  const site = { root: "333", slot: 4, code: "code", salt: "salt" };
  assert.equal(await store.closeQuery("q-1", { state: "proved", proofs, answeredZone: zone, assurance: { ...high, site: "seen" }, site, edition: 7 }, 300), true);
  assert.equal(await store.closeQuery("q-1", { state: "no-proof" }, 301), false);
  const q = await store.query("q-1");
  assert.deepEqual([q?.state, q?.answeredAt, q?.proofs, q?.answeredZone, q?.site, q?.edition], ["proved", 300, proofs, zone, site, 7]);
});

test("a denied question keeps its proof, and what the assurance gate made of it", async () => {
  const store = await ready();
  await ask(store);
  const assurance = {
    score: 70,
    level: "medium" as const,
    findings: ["coarse" as const],
    gate: "step-up" as const,
    taintedBy: null,
    stepUp: { root: "333", tFrom: 260, tTo: 260, level: "medium" as const },
    site: "missing" as const,
  };
  assert.equal(await store.closeQuery("q-1", { state: "denied", proofs, assurance }, 300), true);
  const q = await store.query("q-1");
  assert.deepEqual([q?.state, q?.proofs, q?.assurance], ["denied", proofs, assurance]);
  assert.equal(await store.closeQuery("q-1", { state: "proved" }, 301), false);
});

test("a refused question keeps the phone's reason", async () => {
  const store = await ready();
  await ask(store);
  assert.equal(await store.closeQuery("q-1", { state: "refused", refusal: "too-narrow" }, 300), true);
  const q = await store.query("q-1");
  assert.deepEqual([q?.state, q?.refusal, q?.proofs], ["refused", "too-narrow", null]);
});

test("the inbox holds only this device's waiting, unexpired questions", async () => {
  const store = await ready();
  await store.addDevice({ deviceId: "dev-b", publicKey: "pk-b" });
  await store.setConsent({ ...grantA, deviceId: "dev-b" }, 100);
  await ask(store, { queryId: "open" });
  await ask(store, { queryId: "expired", expiresAt: 299 });
  await ask(store, { queryId: "answered" });
  await ask(store, { queryId: "other-device", deviceId: "dev-b" });
  await ask(store, { queryId: "answered-quietly" });
  await store.closeQuery("answered", { state: "no-proof" }, 260);
  await store.closeQuery("answered-quietly", { state: "no-proof", quiet: true }, 260);
  assert.deepEqual((await store.pendingQueries("dev-a", 300)).map((q) => q.queryId), ["open"]);
});

test("a verifier's questions are listed newest first, and only its own", async () => {
  const store = await ready();
  await store.addVerifier(siteB, "hash-b");
  await store.setConsent({ ...grantA, verifierId: "site-b-gate" }, 100);
  await ask(store, { queryId: "a-1" });
  await ask(store, { queryId: "b-1", verifierId: "site-b-gate" });
  await ask(store, { queryId: "a-2" });
  assert.deepEqual((await store.queriesBy("site-a-security")).map((q) => q.queryId), ["a-2", "a-1"]);
});

test("a long list comes in pages, and can be about a period only", async () => {
  const store = await ready();
  for (let i = 1; i <= 7; i++) await ask(store, { queryId: `q-${i}`, tStart: i * 1000, tEnd: i * 1000 + 600 });
  const ids = async (page: Parameters<SqliteStore["queriesBy"]>[1]) => (await store.queriesBy("site-a-security", page)).map((q) => q.queryId);
  assert.deepEqual(await ids({ limit: 3 }), ["q-7", "q-6", "q-5"]);
  const { seq } = (await store.query("q-5"))!;
  assert.deepEqual(await ids({ limit: 3, before: seq }), ["q-4", "q-3", "q-2"]);
  // Its time has to touch the period, whenever it was asked.
  assert.deepEqual(await ids({ from: 2600, to: 4000 }), ["q-4", "q-3", "q-2"]);
  assert.deepEqual(await ids({ from: 2601, to: 3999 }), ["q-3"]);
  assert.deepEqual(await ids({ from: 2000, to: 9999, before: seq, limit: 1 }), ["q-4"]);
});

test("a closed account's token opens nothing, until it gets a new one", async () => {
  const store = await ready();
  assert.equal(await store.closeVerifier("site-a-security", 500), true);
  assert.equal(await store.verifierByTokenHash("hash-a"), undefined);
  assert.equal((await store.verifier("site-a-security"))?.closedAt, 500, "it is still known, for what it asked before");
  assert.equal(await store.closeVerifier("nobody", 500), false);
  await store.setToken("site-a-security", "hash-new");
  assert.deepEqual([(await store.verifierByTokenHash("hash-new"))?.closedAt, await store.verifierByTokenHash("hash-a")], [null, undefined]);
});

// ---------------- the budget ----------------

test("the budget counts an organisation's questions to one phone, whichever of its verifiers asks", async () => {
  const store = await ready();
  const gate = { ...siteA, verifierId: "site-a-gate" };
  await store.addVerifier(gate, "hash-g");
  await store.addVerifier(siteB, "hash-b");
  await store.addDevice({ deviceId: "dev-b", publicKey: "pk-b" });
  for (const [deviceId, verifierId] of [["dev-a", "site-a-gate"], ["dev-a", "site-b-gate"], ["dev-b", "site-a-security"]]) {
    await store.setConsent({ ...grantA, deviceId, verifierId }, 100);
  }
  const two = { organisation: "Site A", budget: 2 };
  assert.equal(await store.addQuery(question({ queryId: "1" }), two, 250), "ok");
  assert.equal(await store.addQuery(question({ queryId: "2", verifierId: "site-a-gate" }), two, 250), "ok");
  assert.equal(await store.addQuery(question({ queryId: "3" }), two, 250), "over-budget");
  assert.equal(await store.query("3"), undefined);
  assert.equal(await store.addQuery(question({ queryId: "4", verifierId: "site-b-gate" }), { organisation: "Site B", budget: 2 }, 250), "ok");
  assert.equal(await store.addQuery(question({ queryId: "5", deviceId: "dev-b" }), two, 250), "ok");
  assert.deepEqual(await store.questionTimes("Site A", 250), new Map([["dev-a", [850, 850]], ["dev-b", [850]]]));
});

test("a question stops counting 24 hours after its answer, or after it expired unanswered", async () => {
  const store = await ready();
  const one = { organisation: "Site A", budget: 1 };
  assert.equal(await store.addQuery(question({ queryId: "1" }), one, 250), "ok");
  await store.closeQuery("1", { state: "no-proof" }, 400);
  assert.deepEqual(await store.questionTimes("Site A", 400 + DAY - 1), new Map([["dev-a", [400]]]));
  assert.deepEqual(await store.questionTimes("Site A", 400 + DAY), new Map());
  assert.equal(await store.addQuery(question({ queryId: "2" }), one, 400 + DAY - 1), "over-budget");
  assert.equal(await store.addQuery(question({ queryId: "2", expiresAt: 1000 + DAY }), one, 400 + DAY), "ok");
  assert.equal(await store.addQuery(question({ queryId: "3" }), one, 1000 + 2 * DAY - 1), "over-budget");
  assert.equal(await store.addQuery(question({ queryId: "3" }), one, 1000 + 2 * DAY), "ok");
});

test("a quiet answer counts like none at all: from when the question runs out", async () => {
  const store = await ready();
  await ask(store, { queryId: "1" });
  await ask(store, { queryId: "2" });
  await store.closeQuery("1", { state: "no-proof", quiet: true }, 400);
  assert.deepEqual(await store.questionTimes("Site A", 410), new Map([["dev-a", [850, 850]]]));
  const [quiet, none] = [await store.query("1"), await store.query("2")];
  assert.deepEqual([quiet?.state, quiet?.answeredAt, none?.state, none?.answeredAt], ["no-proof", null, "waiting", null]);
});

test("a question the phone itself refused for the budget doesn't count again here", async () => {
  const store = await ready();
  const one = { organisation: "Site A", budget: 1 };
  for (const [queryId, refusal] of [["1", "over-budget"], ["2", "over-budget"], ["3", "no-zone"]] as const) {
    assert.equal(await store.addQuery(question({ queryId }), one, 250), "ok", queryId);
    await store.closeQuery(queryId, { state: "refused", refusal }, 260);
  }
  assert.deepEqual(await store.questionTimes("Site A", 270), new Map([["dev-a", [260]]]), "a refusal for the zone does count");
  assert.equal(await store.addQuery(question({ queryId: "4" }), one, 270), "over-budget");
});

test("a verifier the phone no longer lets ask isn't told about the budget either", async () => {
  const store = await ready();
  const one = { organisation: "Site A", budget: 1 };
  assert.equal(await store.addQuery(question({ queryId: "1" }), one, 250), "ok");
  assert.equal(await store.addQuery(question({ queryId: "2" }), one, 251), "over-budget");
  await store.setConsent({ ...grantA, granted: false, time: 260, signature: "consent-2" }, 260);
  assert.equal(await store.addQuery(question({ queryId: "3" }), one, 270), "not-allowed");
});

// ---------------- verifiers ----------------

test("a verifier is found by its token's hash, and its id can't be taken twice", async () => {
  const store = new SqliteStore();
  assert.equal(await store.addVerifier(siteA, "hash-a"), true);
  assert.equal(await store.addVerifier({ ...siteA, name: "Impostor" }, "hash-b"), false);
  assert.deepEqual(await store.verifierByTokenHash("hash-a"), { ...siteA, ...noKey });
  assert.equal(await store.verifierByTokenHash("hash-b"), undefined);
  assert.deepEqual(await store.verifier("site-a-security"), { ...siteA, ...noKey });
  assert.deepEqual(await store.verifiers(), [{ ...siteA, ...noKey }]);
});

test("a new token replaces the old one at once", async () => {
  const store = await ready();
  assert.equal(await store.setToken("site-a-security", "hash-new"), true);
  assert.equal(await store.verifierByTokenHash("hash-a"), undefined);
  assert.equal((await store.verifierByTokenHash("hash-new"))?.verifierId, "site-a-security");
  assert.equal(await store.setToken("nobody", "hash-x"), false);
});

test("the key a verifier's dashboard made is kept with its account; a newer one replaces it", async () => {
  const store = await ready();
  assert.equal(await store.setVerifierKey("site-a-security", "key-1", 300), true);
  assert.equal(await store.setVerifierKey("site-a-security", "key-2", 400), true);
  const { publicKey, keyAt } = (await store.verifier("site-a-security"))!;
  assert.deepEqual([publicKey, keyAt], ["key-2", 400]);
  assert.equal(await store.setVerifierKey("nobody", "key-1", 300), false);
});

// ---------------- consent ----------------

test("a consent change counts only if it was signed later than the last one", async () => {
  const store = await ready();
  assert.equal(await store.setConsent({ ...grantA, granted: false, signature: "consent-2" }, 101), "stale");
  assert.deepEqual(await store.consent("dev-a", "site-a-security"), grantA);
  assert.equal(await store.setConsent({ ...grantA, granted: false, time: 150, signature: "consent-3" }, 150), "ok");
  assert.equal((await store.consent("dev-a", "site-a-security"))?.granted, false);
});

test("revoking consent closes that verifier's waiting questions to the phone, and no others", async () => {
  const store = await ready();
  await store.addVerifier(siteB, "hash-b");
  await store.setConsent({ ...grantA, verifierId: "site-b-gate" }, 100);
  await ask(store, { queryId: "from-a" });
  await ask(store, { queryId: "from-b", verifierId: "site-b-gate" });
  await store.setConsent({ ...grantA, granted: false, time: 300, signature: "consent-2" }, 305);
  const [a, b] = [await store.query("from-a"), await store.query("from-b")];
  assert.deepEqual([a?.state, a?.answeredAt], ["no-proof", 305]);
  assert.equal(b?.state, "waiting");
});

test("a verifier sees only the phones that currently let it ask", async () => {
  const store = await ready();
  for (const id of ["dev-b", "dev-c"]) await store.addDevice({ deviceId: id, publicKey: `pk-${id}` });
  await store.setConsent({ ...grantA, deviceId: "dev-b", time: 110 }, 110);
  await store.setConsent({ ...grantA, deviceId: "dev-b", granted: false, time: 120 }, 120);
  assert.deepEqual(await store.devicesConsentingTo("site-a-security"), [{ deviceId: "dev-a", since: 100, invite: null }]);
  await store.setConsent({ ...grantA, deviceId: "dev-c", time: 130, invite: "taken-up" }, 130);
  assert.deepEqual(await store.devicesConsentingTo("site-a-security"), [{ deviceId: "dev-c", since: 130, invite: "taken-up" }, { deviceId: "dev-a", since: 100, invite: null }]);
  assert.deepEqual(
    (await store.consentsOf("dev-b")).map((c) => [c.verifierId, c.granted]),
    [["site-a-security", false]],
  );
});

// ---------------- the authorizer and its registry ----------------

test("a setup code makes one key the authorizer, once, before it runs out", async () => {
  const store = new SqliteStore();
  assert.equal(await store.authorizer(), undefined);
  assert.equal(await store.claimAuthorizer("code", "key-1", 100), false, "there's no code yet");
  await store.setSetupCode("code", 200);
  assert.equal(await store.claimAuthorizer("wrong", "key-1", 100), false);
  assert.equal(await store.claimAuthorizer("code", "key-1", 200), true, "good until its last second");
  assert.equal(await store.authorizer(), "key-1");
  assert.equal(await store.claimAuthorizer("code", "key-2", 200), false, "used up");
  await store.setSetupCode("late", 300);
  assert.equal(await store.claimAuthorizer("late", "key-2", 301), false, "run out");
  await store.setSetupCode("first", 400);
  await store.setSetupCode("second", 400);
  assert.equal(await store.claimAuthorizer("first", "key-2", 350), false, "replaced by a newer code");
  assert.equal(await store.claimAuthorizer("second", "key-2", 350), true, "a new code can replace the authorizer");
  assert.equal(await store.authorizer(), "key-2");
});

test("registry editions are numbered in order, with no gaps and no going back", async () => {
  const store = new SqliteStore();
  assert.equal(await store.registry(), undefined);
  assert.equal(await store.publishRegistry(edition(2), "key-1", 100), false);
  assert.equal(await store.publishRegistry(edition(1), "key-1", 100), true);
  assert.equal(await store.publishRegistry(edition(1, { signature: "other" }), "key-1", 101), false);
  assert.equal(await store.publishRegistry(edition(3), "key-1", 101), false);
  assert.equal(await store.publishRegistry(edition(2, { zones: [] }), "key-2", 102), true);
  assert.deepEqual(await store.registry(), { registry: edition(2, { zones: [] }), authorizer: "key-2" });
  assert.deepEqual(await store.registry(1), { registry: edition(1), authorizer: "key-1" }, "and none is ever lost");
  assert.equal(await store.registry(3), undefined);
});

// ---------------- the audit log ----------------

// What an entry says, with the phone it is about in place of the hash that stands for it.
const read = (e: AuditEntry) => ({ ...JSON.parse(e.details), ...(e.phone && { phone: e.phone.deviceId }) });
const details = (entries: AuditEntry[]) => entries.map((e) => [e.type, read(e)]);

// A store where everything that is logged has happened once.
async function eventful() {
  const store = await ready(); // logs the grant
  await store.setSetupCode("code", 200);
  await store.claimAuthorizer("code", "key-1", 110);
  await store.publishRegistry(edition(1), "key-1", 120);
  await ask(store, { queryId: "q-1" }, 250);
  await store.closeQuery("q-1", { state: "proved", proofs, answeredZone: { ...zone, zoneId: "ward" }, assurance: { ...high, site: "seen" } }, 300);
  assert.equal(await store.addQuery(question({ queryId: "q-2" }), { organisation: "Site A", budget: 1 }, 310), "over-budget");
  await ask(store, { queryId: "q-3", side: "outside", parts: 3, tEnd: 480 }, 320);
  await store.closeQuery("q-3", { state: "refused", refusal: "too-narrow" }, 330);
  await ask(store, { queryId: "q-4" }, 340);
  await store.setConsent({ ...grantA, granted: false, time: 350, signature: "consent-2" }, 351);
  assert.equal(await store.addQuery(question({ queryId: "q-5" }), limit, 360), "not-allowed");
  return store;
}

test("every change is logged in one unbroken chain, with what was decided", async () => {
  const log = await (await eventful()).audit();
  const who = { verifierId: "site-a-security", phone: "dev-a" };
  const about = { zone: question().zone, side: "inside", parts: 1, purpose: "Attendance", tStart: 120, tEnd: 180 };
  assert.deepEqual(details(log), [
    ["consent", { ...who, action: "grant", time: 100, signed: textHash("consent-1") }],
    ["authorizer", { publicKey: "key-1" }],
    ["registry", { version: 1, zones: 1, verifiers: 0, signature: "sig-r1" }],
    ["question", { queryId: "q-1", ...who, ...about }],
    ["answer", { queryId: "q-1", ...who, state: "proved", zoneId: "ward", rating: { level: "high", score: 100 }, site: "seen", roots: ["111", "222"] }],
    ["refusal", { queryId: "q-2", ...who, ...about, reason: "over-budget" }],
    ["question", { queryId: "q-3", ...who, ...about, side: "outside", parts: 3, tEnd: 480 }],
    ["answer", { queryId: "q-3", ...who, state: "refused", reason: "too-narrow" }],
    ["question", { queryId: "q-4", ...who, ...about }],
    ["consent", { ...who, action: "revoke", time: 350, signed: textHash("consent-2"), closed: ["q-4"] }],
    ["refusal", { queryId: "q-5", ...who, ...about, reason: "not-allowed" }],
  ]);
  assert.deepEqual(log.map((e) => e.time), [100, 110, 120, 250, 300, 310, 320, 330, 340, 351, 360]);
  assert.deepEqual(await verifyAudit(log), { ok: true, head: { seq: 11, hash: log[10].hash } });
});

test("the pages put every kind of entry into plain words", async () => {
  const log = await (await eventful()).audit();
  const phone = `phone ${shortId("dev-a")}`;
  const area = areaText(question().zone);
  const asked = `Site A security desk asked ${phone} whether it was inside ${area}, from ${dayClock(120)} to ${clock(180)}, for “Attendance”.`;
  assert.deepEqual(log.map((entry) => entryText(entry, (id) => (id === "site-a-security" ? "Site A security desk" : id), [])), [
    `The owner of ${phone} let Site A security desk ask.`,
    "A browser became the admin.",
    "Edition 1 published: 1 zone, 0 approved verifiers.",
    asked,
    `Phone ${shortId("dev-a")} answered Site A security desk: proved, for zone ward, rated High 100, with a site code.`,
    `The server turned away a question from Site A security desk about ${phone}: the organisation's questions about that phone for the day are used up.`,
    `Site A security desk asked ${phone} whether it was outside ${area} in each of 3 equal parts of the time from ${dayClock(120)} to ${clock(480)}, for “Attendance”.`,
    `Phone ${shortId("dev-a")} answered Site A security desk: refused, because together with earlier answers it could place the phone too closely.`,
    asked,
    `The owner of ${phone} stopped Site A security desk asking, which closed 1 open question.`,
    `The server turned away a question from Site A security desk about ${phone}: the phone doesn't let this verifier ask.`,
  ]);
  const own = log.filter((e) => e.phone).map((entry) => entryText(entry, () => "Site A security desk", [], true));
  assert.equal(own[0], "You let Site A security desk ask.");
  assert.equal(own[2], "This phone answered Site A security desk: proved, for zone ward, rated High 100, with a site code.");
  assert.equal(entryText({ ...log[0], phone: undefined }, () => "Site A security desk", []), "The owner of a phone no longer on record let Site A security desk ask.");
});

test("a change that doesn't happen isn't logged", async () => {
  const store = await ready();
  await ask(store);
  await store.closeQuery("q-1", { state: "no-proof" }, 300);
  const before = (await store.audit()).length;
  await store.closeQuery("q-1", { state: "no-proof" }, 301);
  await store.addQuery(question(), limit, 302);
  await store.setConsent({ ...grantA, granted: false, time: 90 }, 303);
  await store.publishRegistry(edition(7), "key-1", 304);
  await store.claimAuthorizer("wrong", "key-1", 305);
  assert.equal((await store.audit()).length, before);
});

test("the log comes in parts, and a verifier's own part of it is only what concerns it", async () => {
  const store = await ready();
  await store.addVerifier(siteB, "hash-b");
  await store.setConsent({ ...grantA, verifierId: "site-b-gate" }, 101);
  await store.publishRegistry(edition(1), "key-1", 102);
  await ask(store, { queryId: "from-a" });
  await ask(store, { queryId: "from-b", verifierId: "site-b-gate" });
  await store.closeQuery("from-a", { state: "no-proof" }, 300);
  assert.deepEqual((await store.audit(0, 2)).map((e) => e.seq), [1, 2]);
  assert.deepEqual((await store.audit(2, 2)).map((e) => e.seq), [3, 4]);
  assert.deepEqual((await store.audit(5)).map((e) => e.seq), [6]);
  assert.deepEqual((await store.auditOf("site-a-security")).map((e) => [e.seq, e.type]), [[6, "answer"], [4, "question"], [1, "consent"]]);
});

test("every question ends in the log, one nobody answered when it runs out", async () => {
  const store = await ready();
  await ask(store, { queryId: "early", expiresAt: 700 });
  await ask(store, { queryId: "late", expiresAt: 900 });
  await store.settle(700); // good until its last second
  assert.equal((await store.audit()).length, 3);
  await store.settle(800);
  await store.settle(801); // once is enough
  await store.setConsent({ ...grantA, verifierId: "site-a-security", granted: true, time: 1000 }, 1000); // whatever comes next, it comes after
  assert.deepEqual((await store.audit()).slice(3).map((e) => [e.time, e.type, JSON.parse(e.details).queryId]), [
    [700, "answer", "early"],
    [900, "answer", "late"],
    [1000, "consent", undefined],
  ]);
  assert.equal((await verifyAudit(await store.audit())).ok, true);
});

test("a quiet answer leaves the same trace as none, at the same time", async () => {
  const store = await ready();
  await ask(store, { queryId: "quiet" });
  await ask(store, { queryId: "never" });
  await store.closeQuery("quiet", { state: "no-proof", quiet: true }, 300);
  assert.deepEqual((await store.auditOf("site-a-security")).map((e) => e.type), ["question", "question", "consent"]);
  await store.settle(900);
  const [never, quiet] = (await store.auditOf("site-a-security")).map((e) => ({ time: e.time, ...read(e) }));
  assert.deepEqual({ ...quiet, queryId: "" }, { ...never, queryId: "" });
  assert.deepEqual([quiet.queryId, never.queryId, quiet.time, quiet.state], ["quiet", "never", 850, "no-proof"]);
});

test("a question closed by a revoke isn't logged again when it would have run out", async () => {
  const store = await ready();
  await ask(store);
  await store.setConsent({ ...grantA, granted: false, time: 300 }, 300);
  const before = (await store.audit()).length;
  await store.settle(9000);
  assert.equal((await store.audit()).length, before);
});

test("whatever ran out is logged in the order it did, a question or a headcount", async () => {
  const store = await ready();
  await store.addHeadcount(headcount({ closesAt: 860 }), 10, 500);
  await ask(store); // open until 850
  await store.addHeadcount(headcount({ headcountId: "h-2", closesAt: 840 }), 10, 501);
  const before = (await store.audit()).length;
  await store.settle(900);
  assert.deepEqual((await store.audit()).slice(before).map((e) => [e.time, e.type]), [[840, "counted"], [850, "answer"], [860, "counted"]]);
});

// ---------------- anonymous headcounts ----------------

const headcount = (change: Partial<NewHeadcount> = {}): NewHeadcount => ({
  headcountId: "h-1",
  verifierId: "site-a-security",
  organisation: "Site A",
  zone: { lat: 18.922, lon: 72.835, radiusMetres: 100 },
  purpose: "Attendance",
  tStart: 120,
  tEnd: 480,
  issuedAt: 500,
  closesAt: 560,
  signature: "sig-h",
  edition: 1,
  phones: 10,
  entries: ["1", "2"],
  entriesRoot: "9",
  ...change,
});

test("only phones that agreed to be counted, and that let the verifier ask, are listed", async () => {
  const store = await ready();
  for (const [deviceId, member] of [["dev-b", "8"], ["dev-c", null]] as const) {
    await store.addDevice({ deviceId, publicKey: "pk" });
    await store.setConsent({ ...grantA, deviceId }, 100);
    await store.setMember({ deviceId, member, time: 90 });
  }
  await store.setMember({ deviceId: "dev-a", member: "7", time: 90 });
  const listed = () => store.membersConsentingTo("site-a-security");
  assert.deepEqual(await listed(), [{ deviceId: "dev-a", member: "7" }, { deviceId: "dev-b", member: "8" }]);
  await store.setConsent({ ...grantA, deviceId: "dev-b", granted: false, time: 200 }, 200);
  assert.deepEqual(await listed(), [{ deviceId: "dev-a", member: "7" }]);
});

test("when a headcount closes, its list goes, and so does how many were counted beyond what is shown", async () => {
  for (const [counted, shown] of [[10, 8], [6, 6], [4, null]] as const) {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteStore(db);
    await store.addVerifier(siteA, "hash-a");
    assert.equal(await store.addHeadcount(headcount(), 10, 500), "ok");
    for (let i = 0; i < counted; i++) assert.equal(await store.addMark("h-1", { nullifier: `${100 + i}`, proof }), true);
    await store.addMark("h-1", { nullifier: "100", proof });
    assert.equal((await store.marks("h-1")).length, counted, "the same phone again is still one");
    assert.deepEqual([await store.entries("h-1"), (await store.headcount("h-1"))?.shown], [["1", "2"], null]);

    await store.settle(561);
    const closed = await store.headcount("h-1");
    assert.deepEqual([closed?.closed, closed?.shown], [true, shown]);
    assert.equal(await store.addMark("h-1", { nullifier: "200", proof }), false);
    assert.equal((await store.marks("h-1")).length, shown ?? 0);
    assert.equal(await store.entries("h-1"), undefined);
    assert.equal(db.prepare("SELECT entries FROM headcounts").get()?.entries, null, "nor is the list left in the file");
    assert.equal(JSON.parse((await store.audit()).at(-1)!.details).count, shown);
  }
});

test("a headcount beyond the daily limit isn't taken, and that is logged", async () => {
  const store = await ready();
  assert.equal(await store.addHeadcount(headcount(), 1, 500), "ok");
  assert.equal(await store.addHeadcount(headcount(), 9, 500), "repeated");
  assert.equal(await store.addHeadcount(headcount({ headcountId: "h-2" }), 1, 501), "over-budget");
  const last = (await store.audit()).at(-1)!;
  const { headcountId, reason } = JSON.parse(last.details);
  assert.deepEqual([last.type, last.time, headcountId, reason], ["refusal", 501, "h-2", "over-budget"]);
  assert.equal(await store.headcount("h-2"), undefined);
});

test("a headcount goes a year after it closed, with its marks", async () => {
  const store = await ready();
  await store.addHeadcount(headcount(), 10, 500);
  for (let i = 0; i < 6; i++) await store.addMark("h-1", { nullifier: `${i}`, proof });
  await store.settle(560 + 365 * DAY);
  assert.deepEqual([(await store.headcountsBy("site-a-security")).length, (await store.marks("h-1")).length], [1, 6]);
  await store.settle(561 + 365 * DAY + 600);
  assert.deepEqual([(await store.headcountsBy("site-a-security")).length, (await store.marks("h-1")).length], [0, 0]);
});

// ---------------- the log's tree, and batches on record ----------------

const batch = (root: string, tFrom: number) => ({ ...batchA, root, tFrom, tTo: tFrom + 9, signature: `sig-${root}` });

test("the batches that came are put on record together, right before the next entry", async () => {
  const store = await ready();
  const three = [batch("111", 100), batch("222", 110), batch("333", 120)];
  for (const c of three) await store.appendCommitment(c, 210);
  assert.equal(await store.placeOf("dev-a", "111"), undefined, "not yet");
  await ask(store);
  await store.appendCommitment(batch("444", 260), 270);
  const [, batches, asked] = await store.audit();
  const { count, root } = JSON.parse(batches.details);
  assert.deepEqual([batches.type, batches.time, count, asked.type], ["batches", 250, 3, "question"]);
  for (const [index, c] of three.entries()) {
    const place = (await store.placeOf("dev-a", c.root))!;
    assert.deepEqual([place.entry, place.index], [batches.seq, index]);
    assert.equal(await isIncluded(await leafHash(await batchHash(c)), index, count, place.path, root), true);
    assert.equal(await isIncluded(await leafHash(await batchHash({ ...c, tTo: 999 })), index, count, place.path, root), false);
  }
  assert.equal(await store.placeOf("dev-a", "444"), undefined, "it came later");
  await store.closeQuery("q-1", { state: "no-proof" }, 280);
  assert.equal((await store.placeOf("dev-a", "444"))?.entry, asked.seq + 1);
  assert.deepEqual((await store.audit()).map((e) => e.type), ["consent", "batches", "question", "batches", "answer"]);
});

test("many batches with nothing else to log get an entry of their own", async () => {
  const store = await ready();
  for (let i = 0; i < 1025; i++) await store.appendCommitment(batch(`${i + 1}`, 1000 + 10 * i), 1010 + 10 * i);
  const log = await store.audit();
  assert.deepEqual(log.map((e) => [e.type, JSON.parse(e.details).count]), [["consent", undefined], ["batches", 1024]]);
  assert.equal(await store.placeOf("dev-a", "1025"), undefined);
});

test("what ran out before is logged first then, too", async () => {
  const store = await ready();
  await ask(store); // open until 850
  for (let i = 0; i < 1024; i++) await store.appendCommitment(batch(`${i + 1}`, 1000 + 10 * i), 1010 + 10 * i);
  assert.deepEqual((await store.audit()).map((e) => [e.time, e.type]), [[100, "consent"], [250, "question"], [850, "answer"], [1010 + 10 * 1023, "batches"]]);
});

test("the log has a hash tree over all its entries, which shows each one's place and that it only grew", async () => {
  const store = await ready();
  const roots = [(await store.logTree()).root];
  for (let i = 1; i < 12; i++) {
    await store.setConsent({ ...grantA, time: 100 + i }, 200 + i);
    const { size, root } = await store.logTree();
    const log = await store.audit();
    assert.deepEqual({ size, root }, { size: i + 1, root: treeOver(log.map((e) => toBase64url(leafOf(e.hash)))).root });
    roots.push(root);
    for (const e of log) assert.equal(await isIncluded(await leafHash(e.hash), e.seq - 1, size, await store.logPath(e.seq, size), root), true);
    for (const [j, before] of roots.entries()) {
      assert.equal(await isContinued({ size: j + 1, root: before }, { size, root }, await store.logGrowth(j + 1, size)), true);
    }
  }
  assert.deepEqual(await store.auditEntry(3), (await store.audit())[2]);
  assert.equal(await store.auditEntry(99), undefined);
});

test("the log has one key, kept with it", async () => {
  const db = new DatabaseSync(":memory:");
  const key = await new SqliteStore(db).logKey();
  assert.deepEqual(await new SqliteStore(db).logKey(), key);
  assert.notDeepEqual(await new SqliteStore().logKey(), key);
});

// ---------------- erasing a phone, and what is kept how long ----------------

test("erasing a phone deletes all about it but the answers others have, and what those rest on", async () => {
  const store = await ready();
  await store.addDevice({ deviceId: "dev-b", publicKey: "pk-b" });
  await store.setMember({ deviceId: "dev-a", member: "7", time: 90 });
  for (const c of [batch("111", 100), batch("222", 110), batch("333", 120), batch("444", 130)]) await store.appendCommitment(c, 210);
  await store.appendCommitment({ ...batch("111", 100), deviceId: "dev-b" }, 210);
  await ask(store);
  await store.closeQuery("q-1", { state: "denied", proofs: [{ root: "111", proof }], assurance: { ...high, gate: "deny", taintedBy: { root: "222", tFrom: 110, tTo: 119, level: "low" } } }, 260);
  await ask(store, { queryId: "q-2", issuedAt: 270, expiresAt: 870 }, 270);
  const known = (await store.audit()).length;

  const erased = { permissions: 1, batches: 2, answers: 2, until: 870 + 365 * DAY };
  assert.deepEqual(await store.eraseDevice("dev-a", 300), erased);
  assert.deepEqual([await store.device("dev-a"), await store.member("dev-a"), await store.consent("dev-a", "site-a-security")], [undefined, null, undefined]);
  assert.equal(await store.keyOf("dev-a"), "pk-a", "so that nothing it signed can bring it back");
  assert.deepEqual((await store.commitmentsOverlapping("dev-a", 0, 999)).map((c) => c.root), ["111", "222"], "the proof's, and the one that spoilt it");
  assert.equal((await store.commitmentsOverlapping("dev-b", 0, 999)).length, 1);
  assert.deepEqual((await store.queriesAbout("dev-a")).map((q) => [q.queryId, q.state]), [["q-2", "no-proof"], ["q-1", "denied"]]);

  const log = await store.audit();
  assert.deepEqual(log.slice(known).map((e) => [e.type, JSON.parse(e.details).state]), [["answer", "no-proof"], ["erasure", undefined]]);
  assert.equal((await verifyAudit(log)).ok, true, "the log is as whole as it was");
  assert.deepEqual([log.filter((e) => e.phone).length, (await store.auditAbout("dev-a")).length], [0, 0], "but doesn't say which phone it was");
  assert.match(entryText(log.at(-1)!, () => "", []), /^The owner of a phone no longer on record had it erased: 1 permission and 2 batches deleted, 2 answers kept/);

  assert.deepEqual(await store.eraseDevice("dev-a", 400), { ...erased, permissions: 0, batches: 0 }, "again: nothing left to do");
  assert.equal((await store.audit()).length, log.length, "and nothing to log");
  assert.equal(await store.eraseDevice("nobody", 400), undefined);
  await store.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
  assert.equal(await store.device("dev-a"), undefined, "registering again doesn't bring it back");
});

test("a question that had run out before its phone was erased ended when it ran out", async () => {
  const store = await ready();
  await ask(store); // open until 850
  await store.eraseDevice("dev-a", 900);
  assert.deepEqual((await store.audit()).slice(2).map((e) => [e.time, e.type]), [[850, "answer"], [900, "erasure"]]);
  assert.equal((await store.query("q-1"))?.answeredAt, null);
});

test("a batch that two answers rest on is kept as long as the later one", async () => {
  const store = await ready();
  await store.appendCommitment(batch("111", 100), 210);
  await ask(store, { queryId: "long", expiresAt: 850 });
  await ask(store, { queryId: "short", expiresAt: 600 });
  for (const queryId of ["long", "short"]) await store.closeQuery(queryId, { state: "proved", proofs: [{ root: "111", proof }], assurance: high }, 260);
  assert.equal((await store.batchesOf("dev-a"))[0].keptUntil, 850 + 365 * DAY);
});

test("batches go after two days unless an answer needs them, and answers after a year", async () => {
  const store = await ready();
  for (const c of [batch("111", 100), batch("222", 110), batch("333", 120)]) await store.appendCommitment(c, 210);
  await ask(store); // open until 850
  await store.closeQuery("q-1", { state: "proved", proofs: [{ root: "111", proof }], assurance: { ...high, stepUp: { root: "222", tFrom: 110, tTo: 119, level: "high" } } }, 260);
  const left = async () => (await store.commitmentsOverlapping("dev-a", 0, 9999)).map((c) => c.root);
  await store.settle(210 + 2 * DAY);
  assert.deepEqual(await left(), ["111", "222", "333"]);
  await store.settle(211 + 2 * DAY);
  assert.deepEqual(await left(), ["111", "222", "333"], "it looks every ten minutes at most");
  await store.settle(211 + 2 * DAY + 600);
  assert.deepEqual(await left(), ["111", "222"]);

  await store.settle(850 + 365 * DAY);
  assert.deepEqual([(await left()).length, (await store.queriesAbout("dev-a")).length, (await store.auditAbout("dev-a")).length], [2, 1, 0], "the log's entries forget the phone a year after they were made");
  await store.settle(851 + 365 * DAY + 600);
  assert.deepEqual([(await left()).length, (await store.queriesAbout("dev-a")).length], [0, 0]);
  assert.deepEqual((await store.audit()).map((e) => e.type), ["consent", "batches", "question", "answer"], "they themselves stay");
  assert.equal((await verifyAudit(await store.audit())).ok, true);
  assert.ok(await store.device("dev-a"), "the phone is still registered");
});

test("an erased phone's key goes when the last answer about it does", async () => {
  const store = await ready();
  await store.appendCommitment(batch("111", 100), 210);
  await ask(store);
  await store.closeQuery("q-1", { state: "proved", proofs: [{ root: "111", proof }], assurance: high }, 260);
  await store.eraseDevice("dev-a", 300);
  await store.settle(850 + 365 * DAY);
  assert.equal(await store.keyOf("dev-a"), "pk-a");
  await store.settle(851 + 365 * DAY + 600);
  assert.equal(await store.keyOf("dev-a"), undefined);
});

test("that goes for an answer that rests on no batch, too", async () => {
  const store = await ready();
  await ask(store);
  await store.closeQuery("q-1", { state: "no-proof" }, 260);
  await store.eraseDevice("dev-a", 300);
  await store.settle(301 + 2 * DAY);
  assert.equal(await store.keyOf("dev-a"), "pk-a");
  await store.settle(851 + 365 * DAY);
  assert.equal(await store.keyOf("dev-a"), undefined);
});

// ---------------- the database file ----------------

test("everything survives closing and reopening the database file", async () => {
  const file = path.join(os.tmpdir(), `queryguard-store-${process.pid}-${Date.now()}.db`);
  try {
    const first = new SqliteStore(file);
    await first.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
    await first.addVerifier(siteA, "hash-a");
    await first.setConsent(grantA, 100);
    await first.appendCommitment(batchA, 210);
    await first.publishRegistry(edition(1), "key-1", 220);
    await ask(first);
    first.close();

    const second = new SqliteStore(file);
    assert.equal((await second.device("dev-a"))?.lastTo, 200);
    assert.equal((await second.commitment("dev-a", "111"))?.receivedAt, 210);
    assert.equal((await second.query("q-1"))?.nonce, question().nonce);
    assert.deepEqual((await second.registry())?.registry, edition(1));
    await ask(second, { queryId: "q-2" }); // the sequence carries on, and so does the log
    assert.ok((await second.query("q-2"))!.seq > (await second.query("q-1"))!.seq);
    assert.equal((await verifyAudit(await second.audit())).ok, true);
    second.close();
  } finally {
    rmSync(file, { force: true });
  }
});

test("a database made for a different schema version is refused, not silently reused", () => {
  for (const version of [2, 99]) {
    const db = new DatabaseSync(":memory:");
    db.exec(`PRAGMA user_version = ${version}`);
    assert.throws(() => new SqliteStore(db), new RegExp(`schema version ${version}`));
  }
});

// Turn a database into what version 5 would have made of the same: no tree, no batches on
// record, and the phone's id in the log's entries themselves.
// The tables of version 6 with what is in them now: the last change only added to them.
function asVersion6(db: DatabaseSync) {
  db.exec(`
    DROP INDEX queries_by_time; DROP TABLE deliveries; DROP TABLE hooks;
    ALTER TABLE verifiers DROP COLUMN closed_at; ALTER TABLE consents DROP COLUMN invite; PRAGMA user_version = 6`);
}

function asVersion5(db: DatabaseSync) {
  asVersion6(db);
  const entries = db.prepare("SELECT * FROM audit WHERE type != 'batches' ORDER BY seq").all() as Record<string, string | number | null>[];
  db.exec("DELETE FROM audit");
  let prevHash = "";
  for (const [i, e] of entries.entries()) {
    const { phone, ...rest } = JSON.parse(`${e.details}`);
    const entry = { seq: i + 1, time: Number(e.time), type: e.type as AuditEntry["type"], details: JSON.stringify(phone ? { ...rest, deviceId: e.device_id } : rest), prevHash };
    const hash = textHash(auditText(entry));
    db.prepare("INSERT INTO audit (seq, time, type, details, prev_hash, hash, verifier_id) VALUES (?, ?, ?, ?, ?, ?, ?)").run(entry.seq, entry.time, entry.type, entry.details, prevHash, hash, e.verifier_id);
    prevHash = hash;
  }
  db.exec(`
    DROP TABLE log_nodes; DROP TABLE log_key; DROP INDEX audit_by_device; DROP INDEX commitments_unrecorded;
    ALTER TABLE audit DROP COLUMN device_id; ALTER TABLE audit DROP COLUMN salt; ALTER TABLE devices DROP COLUMN erased_at;
    ALTER TABLE commitments DROP COLUMN entry; ALTER TABLE commitments DROP COLUMN place; ALTER TABLE commitments DROP COLUMN needed_until;
    ALTER TABLE queries DROP COLUMN asked_entry; ALTER TABLE queries DROP COLUMN ended_entry; PRAGMA user_version = 5`);
}

// And version 4, which had no headcounts either.
function asVersion4(db: DatabaseSync) {
  asVersion5(db);
  db.exec("DROP TABLE marks; DROP TABLE headcounts; DROP TABLE members; PRAGMA user_version = 4");
}

const columns = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(({ name }) => [name, db.prepare(`PRAGMA table_info(${name})`).all()]);

test("a database from an earlier version is brought up to date in place, and keeps everything", async () => {
  for (const downgrade of [asVersion4, asVersion5]) {
    const db = new DatabaseSync(":memory:");
    const before = new SqliteStore(db);
    const now = columns(db);
    await before.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
    await before.addVerifier(siteA, "hash-a");
    await before.setConsent(grantA, 100);
    for (const [root, tFrom] of [["111", 100], ["222", 300], ["999", 500]] as const) await before.appendCommitment({ ...batchA, root, tFrom, tTo: tFrom + 100 }, tFrom + 110);
    await ask(before, {}, 620);
    await before.closeQuery("q-1", { state: "proved", proofs, answeredZone: zone, assurance: high, edition: 1 }, 630);
    downgrade(db);

    const store = new SqliteStore(db);
    assert.deepEqual(columns(db), now, "the same tables as a new one");
    assert.ok(await store.device("dev-a"));
    const old = await store.audit();
    assert.deepEqual(old.map((e) => e.type), ["consent", "question", "answer"]);
    assert.equal((await verifyAudit(old)).ok, true);
    assert.deepEqual(await store.logTree(), { size: 3, root: treeOver(old.map((e) => toBase64url(leafOf(e.hash)))).root });
    assert.deepEqual((await store.auditAbout("dev-a")).map((e) => e.seq), [3, 2, 1]);
    assert.ok(entryText(old[0], () => "Site A", []).startsWith(`The owner of phone ${shortId("dev-a")}`), "an old entry holds the id itself");
    assert.deepEqual([(await store.query("q-1"))?.asked, await store.placeOf("dev-a", "111")], [null, undefined], "nobody knows where it was on record");
    assert.equal(await store.setMember({ deviceId: "dev-a", member: "7", time: 5 }), "ok");
    await store.appendCommitment({ ...batchA, root: "333", tFrom: 700, tTo: 800 }, 810);
    await ask(store, { queryId: "q-2" }, 820);
    const log = await store.audit();
    assert.deepEqual(log.slice(3).map((e) => [e.type, JSON.parse(e.details).count]), [["batches", 1], ["question", undefined]], "only what came since goes on record");
    assert.equal((await verifyAudit(log)).ok, true);
    await store.settle(611 + 2 * DAY);
    assert.deepEqual((await store.commitmentsOverlapping("dev-a", 0, 9999)).map((c) => c.root), ["111", "222", "333"], "what an old answer rests on is kept");
    assert.equal(await new SqliteStore(db).member("dev-a"), "7");
  }
});

test("one that had the signed log already keeps it as it was", async () => {
  const db = new DatabaseSync(":memory:");
  const before = new SqliteStore(db);
  const now = columns(db);
  await before.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
  await before.addVerifier(siteA, "hash-a");
  await before.setConsent(grantA, 100);
  await before.appendCommitment(batchA, 210);
  await ask(before, {}, 250);
  const [log, tree, place, key] = [await before.audit(), await before.logTree(), await before.placeOf("dev-a", "111"), await before.logKey()];
  asVersion6(db);

  const store = new SqliteStore(db);
  assert.deepEqual(columns(db), now, "the same tables as a new one");
  assert.deepEqual([await store.audit(), await store.logTree(), await store.placeOf("dev-a", "111"), await store.logKey()], [log, tree, place, key]);
  assert.equal((await store.verifierByTokenHash("hash-a"))?.closedAt, null);
  await ask(store, { queryId: "q-2" }, 260);
  assert.equal((await verifyAudit(await store.audit())).ok, true, "and goes on from there");
});

test("a file from an earlier version is kept under another name, and a new one started", async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-files-"));
  const file = path.join(folder, "queryguard.db");
  const old = (version: number) => {
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE keepsake (n INTEGER); INSERT INTO keepsake VALUES (${version}); PRAGMA user_version = ${version}`);
    db.close();
  };
  try {
    const first = openStore(file); // there's no file yet
    assert.equal(first.setAside, undefined);
    await first.store.addDevice({ deviceId: "dev-a", publicKey: "pk-a" });
    first.store.close();
    const again = openStore(file);
    assert.ok(again.setAside === undefined && (await again.store.device("dev-a")));
    again.store.close();
    for (const downgrade of [asVersion6, asVersion5, asVersion4]) {
      const before = new DatabaseSync(file);
      downgrade(before);
      before.close();
      const upgraded = openStore(file);
      assert.ok(upgraded.setAside === undefined && (await upgraded.store.device("dev-a")), "one that can be brought up to date is");
      upgraded.store.close();
    }
    rmSync(file);

    for (const name of ["queryguard (version 3).db", "queryguard (version 3, 2).db"]) {
      old(3);
      const { store, setAside } = openStore(file);
      assert.equal(setAside, path.join(folder, name));
      assert.equal(await store.device("dev-a"), undefined);
      store.close();
      rmSync(file);
      const kept = new DatabaseSync(setAside!, { readOnly: true });
      assert.equal(kept.prepare("SELECT n FROM keepsake").get()?.n, 3);
      kept.close();
    }
    old(99);
    assert.throws(() => openStore(file), /schema version 99/, "one from a later version isn't touched");
    assert.equal(readdirSync(folder).length, 3);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
