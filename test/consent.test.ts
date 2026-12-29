// Who may ask: verifier accounts, the phone's signed consent, the verifier's signed
// question and its budget, and the phone's own inbox. No proofs here, so these run fast.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { signConsent } from "../packages/core/src/consent.ts";
import { inboxMessage } from "../packages/core/src/protocol.ts";
import { MAX_NONCE, signQuestion } from "../packages/core/src/protocol.ts";
import type { Policy } from "../packages/core/src/registry.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { DAY, openOffice, questionFrom, SITE, T0 } from "./helpers.ts";

const UNKNOWN_PHONE = "AAAAAAAAAAAAAAAAAAAAAA";

// A server whose authorizer has approved Site A's desk. `question` signs one of the
// desk's questions as its dashboard would, at the server's time.
async function world(policy: Partial<Policy> = {}) {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const server = new Server({ now: () => clock, store: new SqliteStore(db) });
  const office = await openOffice(server, { policy });
  const desk = await office.hire("site-a-security", "Site A", "Site A security desk");
  const question = (deviceId: string, asker = desk, about = {}) => questionFrom(asker, deviceId, clock, about);
  return { server, db, office, desk, token: desk.token, question, at: (t: number) => void (clock = t) };
}

async function phoneOn(server: Server): Promise<DeviceKeys> {
  const keys = await createDeviceKeys();
  await server.registerDevice(keys.publicKey);
  return keys;
}

// ---------------- verifier accounts ----------------

test("a new verifier gets a token once, and the token identifies it", async () => {
  const { server, token } = await world();
  assert.match(token, /^qgv_[A-Za-z0-9_-]{43}$/);
  const me = await server.verifierForToken(token);
  assert.deepEqual([me?.verifierId, me?.name, me?.organisation], ["site-a-security", "Site A security desk", "Site A"]);
  assert.equal(await server.verifierForToken(token.slice(0, -1)), undefined);
  assert.equal(await server.verifierForToken(""), undefined);
});

test("the server keeps only a hash of each verifier token, and a stolen hash doesn't log in", async () => {
  const { server, db, token } = await world();
  const rows = db.prepare("SELECT * FROM verifiers").all();
  assert.ok(JSON.stringify(rows).includes("site-a-security"));
  assert.ok(!JSON.stringify(rows).includes(token.slice(4)), "the token itself was stored");
  assert.equal(await server.verifierForToken(String(rows[0].token_hash)), undefined);
});

test("verifier ids are short lowercase slugs, names are required, and ids can't be reused", async () => {
  const { server } = await world();
  await assert.rejects(server.createVerifier("site-a-security", "Impostor"), /already exists/);
  for (const bad of ["", "ab", "Upper-case", "has space", "-starts-with-dash", "x".repeat(41), "new\nline"]) {
    await assert.rejects(server.createVerifier(bad, "Name"), /verifier id/, JSON.stringify(bad));
  }
  await assert.rejects(server.createVerifier("site-b-gate", "  "), /name/);
});

// ---------------- consent ----------------

test("a verifier can't ask about a phone that hasn't let it, and can't tell that apart from an unknown phone", async () => {
  const { server, question } = await world();
  const phone = await phoneOn(server);
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: false, reason: "not-allowed" });
  assert.deepEqual(await server.ask(await question(UNKNOWN_PHONE)), { ok: false, reason: "not-allowed" });
});

test("once the phone grants consent, that verifier and only that one can ask", async () => {
  const { server, office, question } = await world();
  const siteB = await office.hire("site-b-gate", "Site B");
  const phone = await phoneOn(server);
  assert.deepEqual(await server.setConsent(await signConsent(phone, "site-a-security", "grant", T0)), { ok: true });
  const asked = await question(phone.deviceId);
  assert.deepEqual(await server.ask(asked), { ok: true });
  assert.deepEqual((await server.pending(phone.deviceId)).map((q) => [q.queryId, q.verifierId]), [[asked.queryId, "site-a-security"]]);
  assert.deepEqual(await server.ask(await question(phone.deviceId, siteB)), { ok: false, reason: "not-allowed" });
});

test("after the phone revokes consent the verifier can't ask, and its open questions close as NO PROOF", async () => {
  const { server, question, at } = await world();
  const phone = await phoneOn(server);
  await server.setConsent(await signConsent(phone, "site-a-security", "grant", T0));
  const asked = await question(phone.deviceId);
  assert.deepEqual(await server.ask(asked), { ok: true });
  at(T0 + 10);
  assert.deepEqual(await server.setConsent(await signConsent(phone, "site-a-security", "revoke", T0 + 10)), { ok: true });
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: false, reason: "not-allowed" });
  assert.equal((await server.result(asked.queryId))?.state, "no-proof");
  assert.deepEqual(await server.pending(phone.deviceId), []);
});

test("consent signed by another key, or for a verifier that doesn't exist, is rejected", async () => {
  const { server } = await world();
  const phone = await phoneOn(server);
  const stranger = await createDeviceKeys();
  const forged = { ...(await signConsent(stranger, "site-a-security", "grant", T0)), deviceId: phone.deviceId };
  assert.deepEqual(await server.setConsent(forged), { ok: false, reason: "bad-signature" });
  assert.deepEqual(await server.setConsent(await signConsent(stranger, "site-a-security", "grant", T0)), { ok: false, reason: "unknown-device" });
  assert.deepEqual(await server.setConsent(await signConsent(phone, "nobody-here", "grant", T0)), { ok: false, reason: "unknown-verifier" });
});

test("consent stamped more than five minutes from the server clock is rejected", async () => {
  const { server } = await world();
  const phone = await phoneOn(server);
  for (const time of [T0 - 301, T0 + 301, T0 + 0.5]) {
    assert.deepEqual(await server.setConsent(await signConsent(phone, "site-a-security", "grant", time)), { ok: false, reason: "stale-consent" });
  }
  assert.deepEqual(await server.setConsent(await signConsent(phone, "site-a-security", "grant", T0 - 300)), { ok: true });
});

test("an old grant can't be replayed to undo a later revoke", async () => {
  const { server, question, at } = await world();
  const phone = await phoneOn(server);
  const grant = await signConsent(phone, "site-a-security", "grant", T0);
  assert.deepEqual(await server.setConsent(grant), { ok: true });
  at(T0 + 20);
  assert.deepEqual(await server.setConsent(await signConsent(phone, "site-a-security", "revoke", T0 + 20)), { ok: true });
  assert.deepEqual(await server.setConsent(grant), { ok: false, reason: "stale-consent" });
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: false, reason: "not-allowed" });
});

test("a verifier's phone list shows exactly the phones that currently let it ask", async () => {
  const { server, at } = await world();
  const [stays, leaves, never] = [await phoneOn(server), await phoneOn(server), await phoneOn(server)];
  await server.setConsent(await signConsent(stays, "site-a-security", "grant", T0));
  await server.setConsent(await signConsent(leaves, "site-a-security", "grant", T0));
  at(T0 + 30);
  await server.setConsent(await signConsent(leaves, "site-a-security", "revoke", T0 + 30));
  const { devices } = await server.phonesFor("site-a-security");
  assert.deepEqual(devices, [{ deviceId: stays.deviceId, since: T0, used: 0, nextAt: null, invite: null }]);
  assert.ok(!devices.some((d) => d.deviceId === never.deviceId));
});

// ---------------- the verifier's question ----------------

// A phone that lets Site A's desk ask.
async function asking(policy: Partial<Policy> = {}) {
  const w = await world(policy);
  const phone = await phoneOn(w.server);
  await w.server.setConsent(await signConsent(phone, "site-a-security", "grant", T0));
  return { ...w, phone };
}

test("before there is a registry, nobody can ask", async () => {
  const server = new Server({ now: () => T0 });
  const keys = await createDeviceKeys();
  await server.createVerifier("site-a-security", "Site A");
  assert.deepEqual(await server.ask(await questionFrom({ verifierId: "site-a-security", keys }, UNKNOWN_PHONE, T0)), { ok: false, reason: "no-rules" });
});

test("only a verifier in the registry can ask, until its approval runs out or is withdrawn", async () => {
  const { server, office, phone, question, at } = await asking();
  const approved = office.registry().verifiers;
  await office.publish({ verifiers: [{ ...approved[0], expiresAt: T0 + DAY }] });
  at(T0 + DAY - 1);
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: true });
  at(T0 + DAY);
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: false, reason: "not-approved" });
  await office.publish({ verifiers: approved });
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: true });
  await office.publish({ verifiers: [] });
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: false, reason: "not-approved" });
});

test("a question must be signed with the approved key, and arrive exactly as it was signed", async () => {
  const { server, phone, desk, question } = await asking();
  const other = await createDeviceKeys();
  assert.deepEqual(await server.ask(await question(phone.deviceId, { ...desk, keys: other })), { ok: false, reason: "bad-signature" });
  const signed = await question(phone.deviceId);
  assert.deepEqual(await server.ask({ ...signed, zone: { ...signed.zone, radiusMetres: 50 } }), { ok: false, reason: "bad-signature" });
  assert.deepEqual(await server.ask(signed), { ok: true });
  assert.deepEqual(await server.ask(signed), { ok: false, reason: "repeated" });
});

test("a question must be fresh, and can't stay open longer than ten minutes", async () => {
  const { server, phone, question } = await asking();
  const at = (issuedAt: number, expiresAt = issuedAt + 600) => question(phone.deviceId, undefined, { issuedAt, expiresAt });
  for (const [issuedAt, expiresAt] of [[T0 - 61, undefined], [T0 + 61, undefined], [T0, T0 + 601], [T0, T0 - 1], [T0, T0 + 0.5]] as const) {
    assert.deepEqual(await server.ask(await at(issuedAt, expiresAt)), { ok: false, reason: "stale-question" }, `${issuedAt - T0} to ${expiresAt}`);
  }
  for (const issuedAt of [T0 - 60, T0 + 60]) assert.deepEqual(await server.ask(await at(issuedAt)), { ok: true });
});

test("a backwards window, or a nonce the circuit can't hold, is refused", async () => {
  const { server, phone, desk, question } = await asking();
  for (const window of [{ tStart: T0 + 240, tEnd: T0 + 60 }, { tStart: T0 + 0.5, tEnd: T0 + 60 }]) {
    assert.deepEqual(await server.ask(await question(phone.deviceId, undefined, window)), { ok: false, reason: "bad-window" });
  }
  const { queryId, signature, ...plain } = await question(phone.deviceId);
  for (const nonce of [MAX_NONCE, -1n]) {
    assert.deepEqual(await server.ask(await signQuestion(desk.keys, { ...plain, nonce })), { ok: false, reason: "bad-nonce" }, `${nonce}`);
  }
  assert.deepEqual(await server.ask(await signQuestion(desk.keys, { ...plain, nonce: MAX_NONCE - 1n })), { ok: true });
});

test("a verifier may ask only for what the authorizer approved it for", async () => {
  const { server, office, phone, question } = await asking();
  assert.deepEqual(await server.ask(await question(phone.deviceId, undefined, { purpose: "Marketing" })), { ok: false, reason: "wrong-purpose" });
  await office.publish({ verifiers: [{ ...office.registry().verifiers[0], purposes: ["Attendance", "Marketing"] }] });
  assert.deepEqual(await server.ask(await question(phone.deviceId, undefined, { purpose: "Marketing" })), { ok: true });
});

test("the time must be long enough for the parts it is cut into", async () => {
  const { server, phone, question } = await asking();
  const parts = (n: number, seconds: number) => question(phone.deviceId, undefined, { tStart: T0 - seconds, tEnd: T0 - 1, parts: n });
  for (const [n, seconds] of [[3, 179], [0, 600], [13, 9000], [1.5, 600]]) assert.deepEqual(await server.ask(await parts(n, seconds)), { ok: false, reason: "bad-window" }, `${n} parts`);
  for (const [n, seconds] of [[3, 180], [12, 720]]) assert.deepEqual(await server.ask(await parts(n, seconds)), { ok: true }, `${n} parts`);
  const sideways = { ...(await question(phone.deviceId)), side: "beside" as "inside" };
  assert.deepEqual(await server.ask(sideways), { ok: false, reason: "bad-signature" });
});

test("the budget is shared by an organisation's verifiers, and shows on its phone list", async () => {
  const { server, office, phone, desk, question, at } = await asking({ budget: 2 });
  const gate = await office.hire("site-a-gate", "Site A");
  const rival = await office.hire("rival-desk", "Rival");
  for (const v of [gate, rival]) await server.setConsent(await signConsent(phone, v.verifierId, "grant", T0));
  assert.deepEqual(await server.ask(await question(phone.deviceId, desk)), { ok: true });
  assert.deepEqual(await server.ask(await question(phone.deviceId, gate)), { ok: true });
  assert.deepEqual(await server.ask(await question(phone.deviceId, desk)), { ok: false, reason: "over-budget" });
  assert.deepEqual(await server.ask(await question(phone.deviceId, rival)), { ok: true }, "another organisation has its own");
  const phones = async (verifierId: string) => {
    const { budget, devices } = await server.phonesFor(verifierId);
    return [budget, devices.map((d) => [d.used, d.nextAt])];
  };
  const freesAt = T0 + 600 + DAY; // unanswered: it counts until a day after it expires
  assert.deepEqual(await phones("site-a-security"), [2, [[2, freesAt]]]);
  assert.deepEqual(await phones("site-a-gate"), [2, [[2, freesAt]]]);
  assert.deepEqual(await phones("rival-desk"), [2, [[1, null]]]);
  at(freesAt);
  assert.deepEqual(await server.ask(await question(phone.deviceId, desk)), { ok: true });
});

test("the budget belongs to the organisation the registry names, and a renamed one starts afresh", async () => {
  const { server, office, phone, question } = await asking({ budget: 2 });
  const used = async () => (await server.phonesFor("site-a-security")).devices[0].used;
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: true });
  assert.equal(await used(), 2);
  await office.publish({ verifiers: [{ ...office.registry().verifiers[0], organisation: "Site A Holdings" }] });
  assert.equal(await used(), 0, "the account still says Site A, but the registry is what counts");
  assert.deepEqual(await server.ask(await question(phone.deviceId)), { ok: true });
  assert.equal(await used(), 1);
});

test("what a verifier asked, and what the server refused, is in the log it can read", async () => {
  const { server, office, phone, question } = await asking({ budget: 1 });
  const rival = await office.hire("rival-desk", "Rival");
  const asked = await question(phone.deviceId);
  await server.ask(asked);
  await server.ask(await question(phone.deviceId));
  await server.ask(await question(phone.deviceId, rival));
  await server.ask({ ...asked, signature: "x" }); // not the desk's doing, so not in the log
  const logOf = async (verifierId: string) => (await server.auditOf(verifierId)).entries.map((e) => [e.type, JSON.parse(e.details).reason]);
  const log = await logOf("site-a-security");
  assert.deepEqual(log, [["refusal", "over-budget"], ["question", undefined], ["consent", undefined]]);
  assert.deepEqual(await logOf("rival-desk"), [["refusal", "not-allowed"]]);
});

test("a question may ask about any circle: the registered zones limit the answer, not the question", async () => {
  const { server, phone, question } = await asking();
  assert.deepEqual(await server.ask(await question(phone.deviceId, undefined, { zone: { ...SITE, lat: 18.9213, radiusMetres: 25 } })), { ok: true });
});

// ---------------- the phone's inbox ----------------

test("the phone reads its questions and consents with a fresh signature of its own", async () => {
  const { server, question } = await world();
  const phone = await phoneOn(server);
  await server.setConsent(await signConsent(phone, "site-a-security", "grant", T0));
  const asked = await question(phone.deviceId);
  assert.deepEqual(await server.ask(asked), { ok: true });
  const inbox = await server.readInbox({ deviceId: phone.deviceId, time: T0, signature: await phone.sign(inboxMessage(phone.deviceId, T0)) });
  assert.ok(inbox.ok);
  assert.deepEqual(inbox.queries.map(({ seq, ...q }) => q), [asked], "the question exactly as the verifier signed it");
  assert.deepEqual(inbox.consents, [{ verifierId: "site-a-security", granted: true, time: T0 }]);
  assert.equal(inbox.registryVersion, 1, "so the phone knows when to fetch a new edition");
});

test("nobody else can read a phone's inbox, and an old signature stops working after a minute", async () => {
  const { server, at } = await world();
  const phone = await phoneOn(server);
  const stranger = await createDeviceKeys();
  const read = async (keys: DeviceKeys, time: number) =>
    server.readInbox({ deviceId: phone.deviceId, time, signature: await keys.sign(inboxMessage(phone.deviceId, time)) });
  assert.deepEqual(await read(stranger, T0), { ok: false, reason: "bad-signature" });
  at(T0 + 61);
  assert.deepEqual(await read(phone, T0), { ok: false, reason: "stale-request" });
  assert.deepEqual(
    await server.readInbox({ deviceId: UNKNOWN_PHONE, time: T0 + 61, signature: "x" }),
    { ok: false, reason: "unknown-device" },
  );
});
