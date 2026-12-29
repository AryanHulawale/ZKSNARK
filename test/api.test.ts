// The HTTP API, driven in-process with Fastify's inject(): the same requests the phone
// app, the verifier dashboard and the admin console send, with real keys and real proofs.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../apps/api/src/app.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import { answerQuestion } from "../packages/core/src/answering.ts";
import { verifyAudit } from "../packages/core/src/audit.ts";
import { checkHeadcount } from "../packages/core/src/check.ts";
import { createDeviceKeys, deviceIdFor, type DeviceKeys } from "../packages/core/src/device.ts";
import { publicSignals } from "../packages/core/src/circuit.ts";
import { verifyCommitment } from "../packages/core/src/commitment.ts";
import { bareShape, shapeWith } from "../packages/core/src/geo.ts";
import { QueryGuard } from "../packages/core/src/guard.ts";
import { signHeadcount, type Headcount } from "../packages/core/src/headcount.ts";
import { newCode, takeUp } from "../packages/core/src/invite.ts";
import { checkLogged, follow, isRecorded, type LogJson, type OwnLogJson } from "../packages/core/src/log.ts";
import { adminMessage, effectiveWindow, inboxMessage, queryFromJson, queryToJson, type OwnRequest, type QueryJson } from "../packages/core/src/protocol.ts";
import { signRegistry, verifyRegistry, type RegisteredZone } from "../packages/core/src/registry.ts";
import { makeSiteCode } from "../packages/core/src/siteCode.ts";
import { prove, verify, shutdown } from "../packages/core/src/zk.ts";
import type { AskRequest, HeadcountRequest, HeadcountsJson, InboxJson, RegistryJson, ResultJson } from "../packages/core/src/wire.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { NORTH, openOffice, PURPOSE, questionFrom, SITE, T0, type Asker } from "./helpers.ts";

const circle = { lat: SITE.lat, lon: SITE.lon, radiusMetres: 100 };
const COLABA: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 };
const YARD: RegisteredZone = { zoneId: "yard", name: "Yard", ...shapeWith([{ lat: 18.92, lon: 72.833 }, { lat: 18.92, lon: 72.837 }, { lat: 18.924, lon: 72.835 }]) };

type Call = (
  method: "GET" | "POST",
  url: string,
  options?: { body?: unknown; token?: string; headers?: Record<string, string> },
) => Promise<{ status: number; body: any; headers: Record<string, unknown> }>;

async function bare() {
  let clock = T0;
  const server = new Server({ now: () => clock, store: new SqliteStore() });
  const app = buildApp({ server });
  const call: Call = async (method, url, options = {}) => {
    const auth: Record<string, string> = options.token ? { authorization: `Bearer ${options.token}` } : {};
    const response = await app.inject({ method, url, payload: options.body as object, headers: { ...auth, ...options.headers } });
    const json = String(response.headers["content-type"] ?? "").includes("json");
    return { status: response.statusCode, body: json ? response.json() : response.body, headers: response.headers };
  };
  return { app, server, call, now: () => clock, at: (t: number) => void (clock = t) };
}

// With two registered zones, and two approved verifiers from different organisations.
async function setup() {
  const w = await bare();
  const office = await openOffice(w.server, { zones: [SITE, COLABA] });
  const deskA = await office.hire("site-a-security", "Site A", "Site A security desk");
  const deskB = await office.hire("site-b-gate", "Site B", "Site B gate");
  // A question as the dashboard's request body, signed at the server's time.
  const askAbout = async (deviceId: string, about: Parameters<typeof questionFrom>[3] = {}, asker: Asker = deskA): Promise<AskRequest> => {
    const window = { tStart: T0 - 600, tEnd: T0 - 60 };
    const { queryId: _, verifierId: __, ...body } = queryToJson(await questionFrom(asker, deviceId, w.now(), { ...window, ...about }));
    return body;
  };
  // An admin request, signed the way the console signs it.
  const admin = async (method: "GET" | "POST", url: string, body?: unknown, keys: DeviceKeys = office.authorizer) =>
    w.call(method, url, { body, headers: { "x-qg-time": String(w.now()), "x-qg-signature": await keys.sign(adminMessage(method, url, w.now(), body)) } });
  return { ...w, office, deskA, deskB, siteA: deskA.token, siteB: deskB.token, askAbout, admin };
}

async function phoneOnline(call: Call) {
  const phone = await ProverDevice.create(prove);
  const registered = await call("POST", "/api/devices", { body: { publicKey: phone.publicKey } });
  assert.deepEqual([registered.status, registered.body], [201, { deviceId: phone.deviceId }]);
  return phone;
}

async function letAsk(call: Call, phone: ProverDevice, verifierId = "site-a-security", time = T0) {
  const granted = await call("POST", "/api/consents", { body: await phone.consent(verifierId, "grant", time) });
  assert.deepEqual([granted.status, granted.body], [200, { ok: true }]);
}

async function inboxOf(call: Call, phone: ProverDevice, time = T0) {
  return call("GET", `/api/devices/${phone.deviceId}/inbox`, {
    headers: { "x-qg-time": String(time), "x-qg-signature": await phone.inboxSignature(time) },
  });
}

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

// ---------------- public ----------------

test("the health check reports the server clock, so a phone can spot a wrong clock", async () => {
  const { call } = await setup();
  assert.deepEqual((await call("GET", "/api/health")).body, { ok: true, time: T0 });
});

test("anyone can read the signed registry, so a phone can check the rules and whom to let ask", async () => {
  const before = await bare();
  assert.deepEqual((await before.call("GET", "/api/registry")).body, { authorizer: null, registry: null, superseded: null });
  const { call, office } = await setup();
  const { authorizer, registry }: RegistryJson = (await call("GET", "/api/registry")).body;
  assert.equal(authorizer, office.authorizer.publicKey);
  assert.equal(await verifyRegistry(authorizer, registry!), true);
  assert.deepEqual(registry!.verifiers.map((v) => [v.verifierId, v.name]), [["site-a-security", "Site A security desk"], ["site-b-gate", "Site B gate"]]);
});

test("anyone can read an earlier edition, with who signed it: an answer names the one it was judged by", async () => {
  const { call, office } = await setup();
  const first = (await call("GET", "/api/registry/1")).body;
  assert.equal(first.authorizer, office.authorizer.publicKey);
  assert.deepEqual([await verifyRegistry(first.authorizer, first.registry), first.registry.verifiers.length], [true, 1]);
  assert.deepEqual((await call("GET", "/api/registry/2")).body.registry, office.registry());
  assert.equal((await call("GET", "/api/registry/3")).status, 404);
  for (const junk of ["0", "x", "1.5", "-1"]) assert.ok([400, 404].includes((await call("GET", `/api/registry/${junk}`)).status), junk);
});

test("the circuit files the phone proves with are served, and nothing else from the build folder", async () => {
  const { call } = await setup();
  for (const name of ["geofence", "headcount"]) {
    const vkey = await call("GET", `/circuit/${name}_vkey.json`);
    assert.deepEqual([vkey.status, vkey.body.protocol, vkey.body.nPublic], [200, "groth16", 34], name);
    const wasm = await call("GET", `/circuit/${name}.wasm`);
    assert.equal(wasm.status, 200);
    assert.match(String(wasm.headers["content-type"]), /application\/wasm/);
    assert.equal((await call("GET", `/circuit/${name}.zkey`)).status, 200);
  }
  for (const hidden of ["/circuit/geofence.r1cs", "/circuit/geofence.stamp", "/circuit/pot13_final.ptau", "/circuit/..%2Fgeofence.circom"]) {
    assert.equal((await call("GET", hidden)).status, 404, hidden);
  }
});

test("a verifier reads its older questions page by page, or those of a period", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked: string[] = [];
  for (let i = 0; i < 5; i++) asked.unshift((await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId, { tStart: T0 - 3600 * (i + 1), tEnd: T0 - 3600 * (i + 1) + 600 }) })).body.queryId);
  const list = async (query = "") => (await call("GET", `/api/queries${query}`, { token: siteA })).body as { queries: ResultJson[]; next: string | null };
  const ids = (page: { queries: ResultJson[] }) => page.queries.map((q) => q.queryId);
  const first = await list("?limit=2");
  assert.deepEqual(ids(first), asked.slice(0, 2));
  const second = await list(`?limit=2&before=${first.next}`);
  assert.deepEqual(ids(second), asked.slice(2, 4));
  const last = await list(`?limit=2&before=${second.next}`);
  assert.deepEqual([ids(last), last.next], [asked.slice(4), null], "no more after that");
  assert.deepEqual(ids(await list(`?from=${T0 - 7200}&to=${T0 - 7000}`)), [asked[3]]);
  assert.deepEqual(ids(await list()), asked);
  for (const wrong of ["?limit=0", "?limit=5000", "?before=x", "?from=-1", "?page=2"]) assert.equal((await call("GET", `/api/queries${wrong}`, { token: siteA })).status, 400, wrong);
});

test("the admin can close an account: its token stops working, and a new one opens it again", async () => {
  const { call, admin, siteA, siteB } = await setup();
  const close = () => admin("POST", "/api/admin/verifiers/site-a-security/close", {});
  assert.equal((await call("POST", "/api/admin/verifiers/site-a-security/close", { body: {} })).status, 401);
  assert.deepEqual((await close()).status, 200);
  assert.equal((await call("GET", "/api/me", { token: siteA })).status, 401);
  assert.equal((await call("GET", "/api/me", { token: siteB })).status, 200, "the others go on");
  const accounts = (await admin("GET", "/api/admin/verifiers")).body.verifiers as { verifierId: string; closedAt: number | null }[];
  assert.deepEqual(accounts.map((a) => [a.verifierId, a.closedAt]), [["site-a-security", T0], ["site-b-gate", null]]);
  const { token } = (await admin("POST", "/api/admin/verifiers/site-a-security/token", {})).body;
  assert.equal((await call("GET", "/api/me", { token })).status, 200);
  assert.equal((await admin("POST", "/api/admin/verifiers/nobody-here/close", {})).status, 400);
});

// ---------------- phones ----------------

test("a phone registers with its public key and gets back the id it derives itself", async () => {
  const { call } = await setup();
  await phoneOnline(call);
  for (const publicKey of ["not-a-key", "A".repeat(87)]) {
    assert.equal((await call("POST", "/api/devices", { body: { publicKey } })).status, 400, publicKey);
  }
});

test("the phone reads its inbox with its own fresh signature; anyone else gets 401", async () => {
  const { call, siteA, askAbout, at } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });

  const inbox = await inboxOf(call, phone);
  assert.equal(inbox.status, 200);
  assert.deepEqual(inbox.body.consents, [{ verifierId: "site-a-security", granted: true, time: T0 }]);
  assert.equal(inbox.body.registryVersion, 2);
  const queries = (inbox.body.queries as QueryJson[]).map(queryFromJson);
  assert.deepEqual(queries.map((q) => [q.queryId, q.nonce.toString()]), [[asked.body.queryId, asked.body.nonce]]);
  assert.deepEqual(queries.map((q) => q.seq), [1], "with its place in the server's order");

  const stranger = await createDeviceKeys();
  const forged = await call("GET", `/api/devices/${phone.deviceId}/inbox`, {
    headers: { "x-qg-time": String(T0), "x-qg-signature": await stranger.sign(inboxMessage(phone.deviceId, T0)) },
  });
  assert.equal(forged.status, 401);
  assert.equal((await call("GET", `/api/devices/${phone.deviceId}/inbox`)).status, 401);
  at(T0 + 120);
  assert.equal((await inboxOf(call, phone, T0)).status, 401);
});

test("protocol rule rejections come back as 409 with the server's reason", async () => {
  const { call } = await setup();
  const phone = await phoneOnline(call);
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat, SITE.lon, t);
  // the server clock still says T0, so these readings are from the future
  const commit = await call("POST", "/api/commitments", { body: await phone.closeBatch() });
  assert.deepEqual([commit.status, commit.body], [409, { ok: false, reason: "from-the-future" }]);
  const consent = await call("POST", "/api/consents", { body: await phone.consent("nobody-here", "grant", T0) });
  assert.deepEqual([consent.status, consent.body], [409, { ok: false, reason: "unknown-verifier" }]);
});

test("a batch's integrity counts must match the schema exactly; well-formed but impossible counts get 409", async () => {
  const { call, at } = await setup();
  const phone = await phoneOnline(call);
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat, SITE.lon, t);
  at(T0 + 310);
  const sealed = await phone.closeBatch();
  const { integrity, ...withoutCounts } = sealed;
  const malformed: unknown[] = [
    withoutCounts,
    { ...sealed, integrity: { ...integrity, extra: 1 } },
    { ...sealed, integrity: { ...integrity, jumps: "0" } },
    { ...sealed, integrity: { ...integrity, gaps: 1.5 } },
    { ...sealed, integrity: { ...integrity, coarse: -1 } },
    { ...sealed, integrity: { ...integrity, clockOff: 0 } },
    { ...sealed, integrity: { ...integrity, readings: 0 } },
    { ...sealed, integrity: { ...integrity, readings: 1025 } },
    { ...sealed, integrity: { ...integrity, simulated: undefined } },
    { ...sealed, integrity: { ...integrity, glides: undefined } },
    { ...sealed, witness: undefined },
    { ...sealed, witness: "short" },
  ];
  for (const body of malformed) {
    assert.equal((await call("POST", "/api/commitments", { body })).status, 400, JSON.stringify(body));
  }
  // Well-formed, but more jumps than readings: no phone could have counted that.
  const impossible = await call("POST", "/api/commitments", { body: { ...sealed, integrity: { ...integrity, jumps: 99 } } });
  assert.deepEqual([impossible.status, impossible.body], [409, { ok: false, reason: "bad-integrity" }]);
  const accepted = await call("POST", "/api/commitments", { body: sealed });
  assert.deepEqual([accepted.status, accepted.body], [200, { ok: true, seq: 1 }]); // the server's number for it
});

test("a step-up in an answer must name a batch root as a decimal string, and a site code must be whole", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };
  const answer = { kind: "proof", queryId: asked.body.queryId, zoneId: "site-a", proofs: [{ root: "1", proof }], signature: (await phone.decline(asked.body.queryId)).signature };
  for (const stepUp of [5, "abc", "", "-1", null]) {
    assert.equal((await call("POST", "/api/responses", { body: { ...answer, stepUp } })).status, 400, String(stepUp));
  }
  const { slot, code } = await makeSiteCode(await createDeviceKeys(), "site-a", T0);
  const site = { root: "1", slot, code, salt: "A".repeat(22) };
  for (const change of [{ root: "x" }, { slot: -1 }, { slot: "1" }, { code: "short" }, { salt: undefined }, { zoneId: "site-a" }]) {
    assert.equal((await call("POST", "/api/responses", { body: { ...answer, site: { ...site, ...change } } })).status, 400, JSON.stringify(change));
  }
  // Well-formed, they get past the schema, to the server's rules (here: not the phone's signature).
  for (const extra of [{ stepUp: "123" }, { site }]) {
    const signedWrongly = await call("POST", "/api/responses", { body: { ...answer, ...extra } });
    assert.deepEqual([signedWrongly.status, signedWrongly.body], [409, { ok: false, reason: "bad-signature" }]);
  }
});

// ---------------- verifiers ----------------

test("verifier requests need a valid bearer token", async () => {
  const { call, siteA, deskA, askAbout } = await setup();
  assert.equal((await call("GET", "/api/me")).status, 401);
  assert.equal((await call("GET", "/api/me", { token: `${siteA}x` })).status, 401);
  assert.equal((await call("GET", "/api/me", { headers: { authorization: siteA } })).status, 401);
  assert.equal((await call("GET", "/api/queries")).status, 401);
  assert.equal((await call("POST", "/api/me/key", { body: { publicKey: deskA.keys.publicKey } })).status, 401);
  assert.equal((await call("POST", "/api/queries", { body: await askAbout("AAAAAAAAAAAAAAAAAAAAAA") })).status, 401);
  for (const url of ["/api/me/audit", "/api/devices"]) assert.equal((await call("GET", url)).status, 401, url);
  const me = await call("GET", "/api/me", { token: siteA });
  assert.equal(me.status, 200);
  assert.deepEqual([me.body.verifierId, me.body.name, me.body.organisation], ["site-a-security", "Site A security desk", "Site A"]);
});

test("a verifier can ask about a phone only after the phone lets it", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  const refused = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  assert.deepEqual([refused.status, refused.body], [403, { ok: false, reason: "not-allowed" }]);
  assert.deepEqual((await call("GET", "/api/devices", { token: siteA })).body, { budget: 10, devices: [], registryVersion: 2 });

  await letAsk(call, phone);
  const body = await askAbout(phone.deviceId);
  const asked = await call("POST", "/api/queries", { token: siteA, body });
  assert.equal(asked.status, 201);
  assert.deepEqual([asked.body.state, asked.body.zone, asked.body.nonce, asked.body.proofs], ["waiting", circle, body.nonce, null]);
  assert.deepEqual((await call("GET", "/api/devices", { token: siteA })).body, {
    budget: 10,
    devices: [{ deviceId: phone.deviceId, since: T0, used: 1, nextAt: null, invite: null }],
    registryVersion: 2,
  });
  const again = await call("POST", "/api/queries", { token: siteA, body });
  assert.deepEqual([again.status, again.body], [409, { ok: false, reason: "repeated" }]);

  const invite = await takeUp(newCode(), phone.deviceId);
  const [taken, wrong] = [await phone.consent("site-a-security", "grant", T0 + 1, invite), await phone.consent("site-a-security", "grant", T0 + 2, "Asha")];
  assert.equal((await call("POST", "/api/consents", { body: taken })).status, 200);
  assert.deepEqual((await call("POST", "/api/consents", { body: wrong })).body, { ok: false, reason: "bad-invite" });
  assert.equal((await call("GET", "/api/devices", { token: siteA })).body.devices[0].invite, invite);
});

test("one verifier can't send another's signed question as its own", async () => {
  const { call, siteB, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone, "site-b-gate");
  const stolen = await call("POST", "/api/queries", { token: siteB, body: await askAbout(phone.deviceId) });
  assert.deepEqual([stolen.status, stolen.body], [409, { ok: false, reason: "bad-signature" }]);
});

test("a question about a shape, a time cut into parts, or being outside arrives at the phone as it was signed", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const body = await askAbout(phone.deviceId, { zone: YARD, side: "outside", parts: 3 });
  const asked = await call("POST", "/api/queries", { token: siteA, body });
  assert.equal(asked.status, 201);
  const [query] = (await inboxOf(call, phone)).body.queries as QueryJson[];
  assert.deepEqual([query.zone, query.side, query.parts, query.purpose], [bareShape(YARD), "outside", 3, "Attendance"]);
});

test("a verifier no longer in the registry, or asking for a purpose it isn't approved for, gets 403", async () => {
  const { call, office, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const nosy = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId, { purpose: "Curiosity" }) });
  assert.deepEqual([nosy.status, nosy.body], [403, { ok: false, reason: "wrong-purpose" }]);
  await office.publish({ verifiers: [] });
  const refused = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  assert.deepEqual([refused.status, refused.body], [403, { ok: false, reason: "not-approved" }]);
});

test("malformed questions get 400, never a crash or a half-made question", async () => {
  const { app, call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const good = await askAbout(phone.deviceId);
  const { signature: _, ...unsigned } = good;
  const bad: unknown[] = [
    { ...good, zone: { ...circle, lat: 91 } },
    { ...good, zone: { ...circle, radiusMetres: 0 } },
    { ...good, zone: { ...circle, radiusMetres: 1_000_001 } },
    { ...good, tStart: T0 - 60, tEnd: T0 - 600 },
    { ...good, tStart: "yesterday" },
    { ...good, tStart: T0 - 600.5 },
    { ...good, zone: { ...circle, corners: [{ lat: 1, lon: 1 }] } },
    { ...good, zone: { ...circle, corners: Array(9).fill({ lat: 1, lon: 1 }) } },
    { ...good, side: "near" },
    { ...good, parts: 0 },
    { ...good, parts: 13 },
    { ...good, parts: "2" },
    { ...good, parts: 12 }, // the time is too short for that many
    { ...good, purpose: "" },
    { ...good, purpose: undefined },
    { ...good, nonce: 5 },
    { ...good, nonce: String(2n ** 248n) },
    { ...good, extra: true },
    { ...good, verifierId: "site-b-gate" }, // the token says who is asking
    unsigned,
  ];
  for (const body of bad) {
    assert.equal((await call("POST", "/api/queries", { token: siteA, body })).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await call("GET", "/api/queries", { token: siteA })).body, { queries: [], next: null });
  const notJson = await app.inject({ method: "POST", url: "/api/commitments", payload: "{not json", headers: { "content-type": "application/json" } });
  assert.equal(notJson.statusCode, 400);
});

test("the dashboard asks for its questions every few seconds, and gets them again only when something changed", async () => {
  const { call, siteA, siteB, askAbout, at } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  await letAsk(call, phone, "site-b-gate");
  const list = async (tag?: string, token = siteA) => {
    const { status, body, headers } = await call("GET", "/api/queries", { token, headers: tag ? { "if-none-match": tag } : {} });
    return { status, states: status === 200 ? body.queries.map((q: ResultJson) => q.state) : null, tag: String(headers.etag) };
  };
  const none = await list();
  assert.deepEqual(none.states, []);
  assert.equal((await list(none.tag)).status, 304);
  const { body: question } = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const asked = await list(none.tag);
  assert.deepEqual([asked.status, asked.states], [200, ["waiting"]]);
  assert.equal((await list(asked.tag)).status, 304);
  assert.deepEqual((await list(undefined, siteB)).states, []);
  at(question.expiresAt + 1); // nobody answered
  const late = await list(asked.tag);
  assert.deepEqual([late.status, late.states], [200, ["no-proof"]]);
  assert.equal((await list(late.tag)).status, 304);
});

test("a verifier can't see or find another verifier's questions", async () => {
  const { call, siteA, siteB, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  assert.equal((await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteA })).status, 200);
  assert.equal((await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteB })).status, 404);
  assert.deepEqual((await call("GET", "/api/queries", { token: siteB })).body, { queries: [], next: null });
  assert.equal((await call("GET", "/api/queries/no-such-question", { token: siteA })).status, 404);
});

// ---------------- end to end ----------------

test("over HTTP: commit, ask, prove; the verifier sees PROVED and can check the proof itself", async () => {
  const { call, siteA, askAbout, at } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat + 30 * NORTH, SITE.lon, t); // 30 m north: inside
  at(T0 + 310);
  const sealed = await phone.closeBatch();
  const commit = await call("POST", "/api/commitments", { body: sealed });
  assert.deepEqual([commit.status, commit.body], [200, { ok: true, seq: 1 }]);
  phone.accepted(sealed.root, commit.body.seq);

  at(T0 + 400);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId, { tStart: T0 + 60, tEnd: T0 + 240 }) });
  const inbox = await inboxOf(call, phone, T0 + 400);
  const answer = await phone.respond(queryFromJson(inbox.body.queries[0]), SITE);
  assert.equal(answer.kind, "proof");
  const sent = await call("POST", "/api/responses", { body: answer });
  assert.deepEqual([sent.status, sent.body], [200, { ok: true, state: "proved" }]);

  const result: ResultJson = (await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteA })).body;
  assert.equal(result.state, "proved");
  assert.deepEqual(result.assurance, { score: 100, level: "high", findings: [], gate: "proceed", taintedBy: null, stepUp: null, site: null });
  assert.deepEqual([result.answeredZone, result.edition], [bareShape(SITE), 2], "the zone's numbers, and no name");
  // The verifier's own check, without trusting the server's word: the batch is one the
  // phone signed, with the key its id comes from...
  const { publicKey, commitments: [commitment], stepUp, taintedBy, site } = result.evidence!;
  assert.deepEqual([stepUp, taintedBy, site], [null, null, null]);
  assert.equal(await deviceIdFor(publicKey), result.deviceId);
  const [{ root, proof }] = result.proofs!;
  assert.deepEqual([commitment.deviceId, commitment.root], [result.deviceId, root]);
  assert.equal(await verifyCommitment(publicKey, commitment), true);
  // ...and the proof is valid for the claim its own question makes about that batch.
  const window = effectiveWindow(result, commitment)!;
  assert.equal(await verify(publicSignals({ root, nonce: BigInt(result.nonce), inside: true, area: SITE, window }), proof), true);

  const list = await call("GET", "/api/queries", { token: siteA });
  assert.deepEqual(list.body.queries.map((q: ResultJson) => [q.queryId, q.state]), [[result.queryId, "proved"]]);
});

test("a declined question reads as NO PROOF, with nothing else to see", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const sent = await call("POST", "/api/responses", { body: await phone.decline(asked.body.queryId) });
  assert.deepEqual([sent.status, sent.body], [200, { ok: true, state: "no-proof" }]);
  const result: ResultJson = (await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteA })).body;
  assert.deepEqual(
    [result.state, result.proofs, result.edition, result.assurance, result.evidence],
    ["no-proof", null, null, null, null],
  );
});

test("a proof response missing its proof, or the zone it is about, is malformed, not a crash", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const decline = await phone.decline(asked.body.queryId);
  const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["5", "6", "1"] };
  const good = { root: "1", proof };
  for (const part of [{}, { zoneId: "site-a" }, { proofs: [good] }, ...[[], [{ root: "1" }], [{ proof }], [{ ...good, extra: 1 }], Array(13).fill(good)].map((proofs) => ({ zoneId: "site-a", proofs }))]) {
    const response = await call("POST", "/api/responses", { body: { ...decline, kind: "proof", ...part } });
    assert.equal(response.status, 400, JSON.stringify(part).slice(0, 60));
  }
});

test("a refusal carries one of QueryGuard's reasons, and the verifier sees it", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const refusal = await phone.refuse(asked.body.queryId, "no-zone", "explained");
  for (const body of [{ ...refusal, reason: "because" }, { ...refusal, reason: undefined }]) {
    assert.equal((await call("POST", "/api/responses", { body })).status, 400, JSON.stringify(body));
  }
  const sent = await call("POST", "/api/responses", { body: refusal });
  assert.deepEqual([sent.status, sent.body], [200, { ok: true, state: "refused" }]);
  const result: ResultJson = (await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteA })).body;
  assert.deepEqual([result.state, result.refusal, result.proofs, result.evidence], ["refused", "no-zone", null, null]);
});

test("over HTTP with QueryGuard: asked too closely, the phone answers for the zone around it, then refuses", async () => {
  const { call, siteA, askAbout, at } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat, SITE.lon, t);
  at(T0 + 310);
  const sealed = await phone.closeBatch();
  phone.accepted(sealed.root, (await call("POST", "/api/commitments", { body: sealed })).body.seq);

  const guard = new QueryGuard(phone.deviceId);
  const { authorizer, registry }: RegistryJson = (await call("GET", "/api/registry")).body;
  assert.equal(await guard.learn(authorizer!, registry!), "adopted");
  guard.consent("site-a-security", true, T0);

  // The verifier asks about a zone; QueryGuard rules; the phone answers. As in the apps.
  const ask = async (zone: { lat: number; lon: number; radiusMetres: number }) => {
    const body = await askAbout(phone.deviceId, { zone, tStart: T0 + 60, tEnd: T0 + 240 });
    const { queryId } = (await call("POST", "/api/queries", { token: siteA, body })).body;
    const query = queryFromJson((await inboxOf(call, phone, T0 + 310)).body.queries[0]);
    const { ruling, receipt } = await answerQuestion({
      phone,
      guard,
      query,
      now: () => T0 + 310,
      stepUp: async () => undefined,
      save: async () => undefined,
      send: async (body) => (await call("POST", "/api/responses", { body })).body,
    });
    const result: ResultJson = (await call("GET", `/api/queries/${queryId}`, { token: siteA })).body;
    assert.equal(receipt && "state" in receipt ? receipt.state : undefined, result.state);
    return [ruling.action, result.state, result.answeredZone?.radiusMetres ?? result.refusal];
  };
  assert.deepEqual(await ask(SITE), ["allow", "proved", 100]);
  assert.deepEqual(await ask({ lat: 18.9222, lon: 72.8352, radiusMetres: 30 }), ["coarsen", "proved", 100]);
  assert.deepEqual(await ask({ lat: 18.95, lon: 72.835, radiusMetres: 100 }), ["deny", "refused", "no-zone"]);
});

// ---------------- anonymous headcounts ----------------

// A headcount as the dashboard's request body.
async function headcountBody(desk: Asker, now: number, about: Partial<Headcount> = {}): Promise<HeadcountRequest & { id: string }> {
  const asked = { verifierId: desk.verifierId, zone: circle, purpose: PURPOSE, tStart: T0 - 600, tEnd: T0 - 1, issuedAt: now, closesAt: now + 60, ...about };
  const { verifierId: _, headcountId: id, ...body } = await signHeadcount(desk.keys, asked);
  return { ...body, id };
}

test("over HTTP: seven phones agree to be counted, five were there, and the verifier learns that number and no more", async () => {
  const { call, deskA, siteA, siteB, at } = await setup();
  const phones: ProverDevice[] = [];
  for (let i = 0; i < 7; i += 1) {
    const phone = await phoneOnline(call);
    await letAsk(call, phone);
    const counted = await call("POST", "/api/members", { body: await phone.beCounted(true, T0) });
    assert.deepEqual([counted.status, counted.body], [200, { ok: true }]);
    for (let t = T0 - 300; t <= T0 - 60; t += 30) phone.record(SITE.lat + (i < 5 ? 10 : 400) * NORTH, SITE.lon, t);
    const batch = await phone.closeBatch();
    const sent = await call("POST", "/api/commitments", { body: batch });
    phone.accepted(batch.root, sent.body.seq);
    phones.push(phone);
  }
  const { id, ...body } = await headcountBody(deskA, T0);
  assert.equal((await call("POST", "/api/headcounts", { body })).status, 401);
  assert.equal((await call("POST", "/api/headcounts", { body, token: siteB })).status, 409); // another verifier's signature
  const asked = await call("POST", "/api/headcounts", { body, token: siteA });
  assert.deepEqual([asked.status, asked.body], [201, { ok: true, headcountId: id }]);

  for (const phone of phones) {
    const inbox: InboxJson = (await inboxOf(call, phone)).body;
    assert.equal(inbox.member, `${phone.member}`);
    assert.deepEqual(inbox.headcounts, [{ ...body, verifierId: deskA.verifierId, headcountId: id, phones: 7 }]);
    const { entries } = (await call("GET", `/api/headcounts/${id}/entries`)).body as { entries: string[] };
    assert.equal(entries.length, 7);
    const mark = await phone.mark(inbox.headcounts[0], entries.map(BigInt));
    if (!mark) continue;
    const sent = await call("POST", `/api/headcounts/${id}/marks`, { body: mark });
    assert.deepEqual([sent.status, sent.body], [200, { ok: true }]);
  }

  const mine = async (): Promise<HeadcountsJson> => (await call("GET", "/api/headcounts", { token: siteA })).body;
  const open = await mine();
  assert.deepEqual([open.used, open.budget, open.headcounts.map((h) => [h.state, h.count])], [1, 10, [["open", null]]]);
  at(T0 + 61);
  const [closed] = (await mine()).headcounts;
  assert.deepEqual([closed.state, closed.count, closed.phones, "marks" in closed], ["closed", 5, 7, false]);
  // The marks come with one headcount at a time: the list is fetched over and over.
  const whole = (await call("GET", `/api/headcounts/${id}`, { token: siteA })).body;
  assert.deepEqual({ ...whole, marks: whole.marks.length }, { ...closed, marks: 5 });
  assert.deepEqual(await checkHeadcount(whole, { verifyProof: (signals, proof) => verify(signals, proof, "headcount"), ownKey: deskA.keys.publicKey, zones: [SITE] }), { valid: true });
  assert.deepEqual([(await call("GET", `/api/headcounts/${id}`)).status, (await call("GET", `/api/headcounts/${id}`, { token: siteB })).status], [401, 404]);
  assert.equal((await call("GET", `/api/headcounts/${id}/entries`)).status, 404);
  assert.deepEqual((await call("GET", "/api/headcounts", { token: siteB })).body.headcounts, []);
  assert.equal((await call("GET", "/api/headcounts")).status, 401);
});

test("malformed headcounts and marks get 400, and one the rules don't allow is told why", async () => {
  const { call, deskA, siteA } = await setup();
  const { id, ...body } = await headcountBody(deskA, T0);
  for (const change of [{ zone: { lat: 1 } }, { purpose: "" }, { closesAt: -1 }, { signature: "x" }, { extra: 1 }]) {
    assert.equal((await call("POST", "/api/headcounts", { token: siteA, body: { ...body, ...change } })).status, 400, Object.keys(change).join());
  }
  const refused = await call("POST", "/api/headcounts", { token: siteA, body });
  assert.deepEqual([refused.status, refused.body], [409, { ok: false, reason: "too-few-phones" }]);
  const payroll = (await headcountBody(deskA, T0, { purpose: "Payroll" })) as Partial<Awaited<ReturnType<typeof headcountBody>>>;
  delete payroll.id;
  assert.equal((await call("POST", "/api/headcounts", { token: siteA, body: payroll })).status, 403);
  const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"] };
  for (const mark of [{}, { nullifier: "x", proof }, { nullifier: "5", proof: {} }, { nullifier: "5", proof, deviceId: "me" }]) {
    assert.equal((await call("POST", `/api/headcounts/${id}/marks`, { body: mark })).status, 400);
  }
  assert.equal((await call("POST", `/api/headcounts/${id}/marks`, { body: { nullifier: "5", proof } })).status, 404);
  assert.equal((await call("GET", `/api/headcounts/${id}/entries`)).status, 404);
  assert.equal((await call("POST", "/api/members", { body: { deviceId: "x", member: "5", time: T0, signature: "x" } })).status, 400);
});

// ---------------- the admin console ----------------

test("publishing over HTTP: the registry's own signature is what counts", async () => {
  const { call, office } = await setup();
  const publish = (body: unknown) => call("POST", "/api/registry", { body });
  const { publicKey: siteKey } = await createDeviceKeys();
  const edition = await office.edition({ zones: [SITE, { ...YARD, siteKey }] });
  const malformed: unknown[] = [
    { ...edition, note: "not signed" },
    { ...edition, zones: [{ ...SITE, colour: "red" }] },
    { ...edition, zones: [{ ...SITE, siteKey: "short" }] },
    { ...edition, zones: [{ ...YARD, corners: [{ ...YARD.corners![0], colour: "red" }, ...YARD.corners!.slice(1)] }] },
    { ...edition, verifiers: edition.verifiers.map((v) => ({ ...v, purposes: undefined })) },
    { ...edition, policy: { ...edition.policy, extra: 1 } },
    { ...edition, version: "3" },
    { ...edition, signature: "short" },
    { ...edition, verifiers: undefined },
  ];
  for (const body of malformed) assert.equal((await publish(body)).status, 400, JSON.stringify(body).slice(0, 80));
  const forged = await publish(await signRegistry(await createDeviceKeys(), edition));
  assert.deepEqual([forged.status, forged.body], [409, { ok: false, reason: "bad-signature" }]);
  const tooSmall = await publish(await office.edition({ zones: [{ ...SITE, radiusMetres: 50 }] }));
  assert.deepEqual([tooSmall.status, tooSmall.body.reason], [409, "bad-registry"]);
  assert.match(tooSmall.body.problem, /smaller than the smallest zone/);
  assert.deepEqual((await publish(edition)).body, { ok: true });
  assert.deepEqual((await call("GET", "/api/registry")).body.registry, edition);
});

test("a registry with hundreds of zones can be published", async () => {
  const { call, office } = await setup();
  const zones = Array.from({ length: 900 }, (_, i) => ({ ...SITE, zoneId: `zone-${i}`, name: `Zone number ${i}`, lat: (18_000 + i) / 1000 }));
  assert.equal((await call("POST", "/api/registry", { body: await office.edition({ zones }) })).status, 200);
});

test("the admin claims the server over HTTP with a setup code, once", async () => {
  const { server, call } = await bare();
  const { publicKey } = await createDeviceKeys();
  const code = await server.newSetupCode();
  assert.equal((await call("POST", "/api/admin/claim", { body: { code } })).status, 400);
  const wrong = await call("POST", "/api/admin/claim", { body: { code: "qga_wrong", publicKey } });
  assert.deepEqual([wrong.status, wrong.body], [409, { ok: false, reason: "bad-code" }]);
  assert.deepEqual((await call("POST", "/api/admin/claim", { body: { code, publicKey } })).body, { ok: true });
  assert.equal((await call("GET", "/api/registry")).body.authorizer, publicKey);
  assert.equal((await call("POST", "/api/admin/claim", { body: { code, publicKey } })).status, 409);
});

test("after another key takes over, the last edition is offered to start from, not as the rules", async () => {
  const { server, call, office } = await setup();
  const { publicKey } = await createDeviceKeys();
  await call("POST", "/api/admin/claim", { body: { code: await server.newSetupCode(), publicKey } });
  assert.deepEqual((await call("GET", "/api/registry")).body, { authorizer: publicKey, registry: null, superseded: office.registry() });
});

test("every admin route needs the authorizer's signature on that very request", async () => {
  const { call, admin, office, now } = await setup();
  const stranger = await createDeviceKeys();
  const account = { verifierId: "new-desk", name: "New desk", organisation: "New" };
  const routes = [
    ["GET", "/api/admin/verifiers", undefined],
    ["POST", "/api/admin/verifiers", account],
    ["POST", "/api/admin/verifiers/site-a-security/token", {}],
    ["GET", "/api/admin/audit?after=0", undefined],
    ["GET", "/api/admin/sites", undefined],
  ] as const;
  for (const [method, url, body] of routes) {
    assert.equal((await call(method, url, { body })).status, 401, `${method} ${url} unsigned`);
    assert.equal((await admin(method, url, body, stranger)).status, 401, `${method} ${url} signed by a stranger`);
  }
  // The signature covers the address and the body, not just the route.
  const headers = async (url: string, body?: unknown) => ({
    "x-qg-time": String(now()),
    "x-qg-signature": await office.authorizer.sign(adminMessage(body ? "POST" : "GET", url, now(), body)),
  });
  assert.equal((await call("GET", "/api/admin/audit?after=0", { headers: await headers("/api/admin/audit?after=5") })).status, 401);
  assert.equal((await call("POST", "/api/admin/verifiers", { body: { ...account, name: "Other" }, headers: await headers("/api/admin/verifiers", account) })).status, 401);
  for (const [method, url, body] of routes) assert.ok((await admin(method, url, body)).status < 300, `${method} ${url}`);
});

test("a site's screen says it is there, and only the admin sees the list", async () => {
  const { call, admin, now } = await setup();
  const { publicKey } = await createDeviceKeys();
  const off = `${publicKey.slice(0, -4)}AAAA`; // the right length, but no point on the curve
  for (const body of [{ publicKey: "junk", name: "Gate" }, { publicKey: off, name: "Gate" }, { publicKey, name: "" }, { publicKey }]) {
    assert.equal((await call("POST", "/api/sites", { body })).status, 400);
  }
  assert.deepEqual((await call("POST", "/api/sites", { body: { publicKey, name: "Gate" } })).body, { ok: true });
  assert.deepEqual((await admin("GET", "/api/admin/sites")).body, { sites: [{ publicKey, name: "Gate", at: now() }] });
});

test("the admin opens an account, its holder sends in a key, and the admin sees it", async () => {
  const { call, admin } = await setup();
  const created = await admin("POST", "/api/admin/verifiers", { verifierId: "new-desk", name: "New desk", organisation: "New" });
  assert.equal(created.status, 201);
  const { token } = created.body;
  const { publicKey } = await createDeviceKeys();
  assert.equal((await call("POST", "/api/me/key", { token, body: { publicKey: "junk" } })).status, 400);
  assert.deepEqual((await call("POST", "/api/me/key", { token, body: { publicKey } })).body, { ok: true });
  const { verifiers } = (await admin("GET", "/api/admin/verifiers")).body;
  assert.deepEqual(verifiers.find((v: { verifierId: string }) => v.verifierId === "new-desk"), {
    verifierId: "new-desk", name: "New desk", organisation: "New", createdAt: T0, publicKey, keyAt: T0, closedAt: null,
  });
  assert.ok(!JSON.stringify(verifiers).includes(token));

  const renewed = await admin("POST", "/api/admin/verifiers/new-desk/token", {});
  assert.equal((await call("GET", "/api/me", { token })).status, 401);
  assert.equal((await call("GET", "/api/me", { token: renewed.body.token })).body.publicKey, publicKey);
  for (const body of [{ verifierId: "new-desk", name: "Again", organisation: "New" }, { verifierId: "Bad Id", name: "x", organisation: "x" }]) {
    assert.equal((await admin("POST", "/api/admin/verifiers", body)).status, 400, body.verifierId);
  }
  assert.equal((await admin("POST", "/api/admin/verifiers/nobody-here/token", {})).status, 400);
});

test("anyone can follow how far the log has come; a verifier gets its own entries, and what the log says of an answer", async () => {
  const { call, siteA, siteB, office, askAbout, at } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const first = (await call("GET", "/api/log")).body as LogJson;
  assert.deepEqual([first.key, first.head.size, first.growth], [office.registry().logKey, 4, null]);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  assert.equal(asked.body.logged.seq, 5, "the entry is named at once");
  await call("POST", "/api/responses", { body: await phone.decline(asked.body.queryId) });
  const about = `/api/queries/${asked.body.queryId}/log`;
  assert.deepEqual((await call("GET", about, { token: siteA })).body, { logged: null }, "no head covers it yet");
  at(T0 + 60);
  const { logged } = (await call("GET", about, { token: siteA })).body;
  const result = (await call("GET", `/api/queries/${asked.body.queryId}`, { token: siteA })).body;
  assert.equal((await checkLogged(result, logged, first.key)).valid, true);
  assert.deepEqual([(await call("GET", about, { token: siteB })).status, (await call("GET", about)).status], [404, 401]);

  const own = (await call("GET", `/api/me/audit?since=${first.head.size}`, { token: siteA })).body as OwnLogJson;
  const followed = await follow({ key: first.key, head: first.head, since: T0 }, own, office.registry().logKey, T0 + 60);
  assert.ok(followed.ok && followed.seen.head.size === 6);
  assert.deepEqual(await Promise.all(own.entries.map((e) => isRecorded(e, own.head))), [true, true, true]);
  for (const since of ["-1", "x", "1.5", ""]) assert.equal((await call("GET", `/api/log?since=${since}`)).status, 400, since);
  assert.equal((await call("GET", "/api/log?since=999")).body.growth, null);
});

test("a phone reads what the server has about it, and has it erased, each with a signature for just that", async () => {
  const { call, siteA, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  const signed = async (what: OwnRequest) => ({ headers: { "x-qg-time": String(T0), "x-qg-signature": await phone.signed(what, T0) } });
  const own = `/api/devices/${phone.deviceId}`;
  const log = await call("GET", `${own}/log?since=0`, await signed("log"));
  assert.deepEqual([log.status, log.body.entries.map((e: { type: string }) => e.type)], [200, ["question", "consent"]]);
  const data = await call("GET", `${own}/data`, await signed("data"));
  assert.deepEqual([data.status, data.body.permissions.length, data.body.questions.length], [200, 1, 1]);
  assert.deepEqual([(await call("GET", `${own}/data`)).status, (await call("GET", `${own}/data`, await signed("log"))).status], [401, 401]);
  assert.equal((await call("POST", `${own}/erase`, { body: { all: true }, ...(await signed("erase")) })).status, 400);
  const erased = await call("POST", `${own}/erase`, { body: {}, ...(await signed("erase")) });
  assert.deepEqual([erased.status, erased.body.ok, erased.body.permissions], [200, true, 1]);
  const again = await call("POST", "/api/devices", { body: { publicKey: phone.publicKey } });
  assert.deepEqual([again.status, again.body], [410, { ok: false, reason: "erased" }]);
  assert.deepEqual((await call("GET", `${own}/data`, await signed("data"))).body, { ok: false, reason: "unknown-device" });
});

test("the admin reads the whole audit log in order and can check it; a verifier reads only its own part", async () => {
  const { call, admin, siteA, siteB, askAbout } = await setup();
  const phone = await phoneOnline(call);
  await letAsk(call, phone);
  const asked = await call("POST", "/api/queries", { token: siteA, body: await askAbout(phone.deviceId) });
  await call("POST", "/api/responses", { body: await phone.decline(asked.body.queryId) });
  const { entries } = (await admin("GET", "/api/admin/audit?after=0")).body;
  assert.deepEqual(entries.map((e: { type: string }) => e.type), ["authorizer", "registry", "registry", "consent", "question", "answer"]);
  assert.equal((await verifyAudit(entries)).ok, true);
  assert.deepEqual((await admin("GET", "/api/admin/audit?after=4")).body.entries, entries.slice(4));
  assert.equal((await admin("GET", "/api/admin/audit?after=-1")).status, 400);
  const own = (await call("GET", "/api/me/audit", { token: siteA })).body as OwnLogJson;
  assert.deepEqual(own.entries.map(({ path: _, ...entry }) => entry), entries.slice(3).reverse());
  assert.deepEqual((await call("GET", "/api/me/audit", { token: siteB })).body.entries, []);
});
