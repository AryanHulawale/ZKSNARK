// The server inside a page (apps/web/src/local) against the real one: the same requests get
// the same answers. And the one that is kept in the browser, with several tabs on it.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../apps/api/src/app.ts";
import { keptServer } from "../apps/web/src/local/pageServer.ts";
import { answer, type Method } from "../apps/web/src/local/routes.ts";
import { memoryStorage } from "../apps/web/src/shared/storage.ts";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { MemoryStore } from "../packages/core/src/memoryStore.ts";
import { adminMessage, ownMessage, queryFromJson, queryToJson } from "../packages/core/src/protocol.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import { DEFAULT_POLICY, signRegistry, type Registry } from "../packages/core/src/registry.ts";
import { Server } from "../packages/core/src/server.ts";
import { Service } from "../packages/core/src/service.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { prove, shutdown, verify } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { PURPOSE, questionFrom, SITE, T0 } from "./helpers.ts";
import { walk } from "./site.ts";

before(async () => {
  await ensureArtifacts();
});
after(shutdown);

type Said = { status: number; body: any; tag: string | null };
type Ask = (method: Method, url: string, body?: unknown, headers?: Record<string, string>) => Promise<Said>;

let clock = T0;
const now = () => clock;

function real(): Ask {
  const app = buildApp({ server: new Server({ now, store: new SqliteStore() }), localAdmin: "first" });
  return async (method, url, body, headers) => {
    const r = await app.inject({ method, url, payload: body as object, headers });
    return { status: r.statusCode, body: r.body ? r.json() : null, tag: (r.headers.etag as string | undefined) ?? null };
  };
}

function inPage(): Ask {
  const service = new Service({ now, store: new MemoryStore(), verify });
  return (method, url, body, headers = {}) => answer(service, { method, url, body, headers });
}

// What each makes up for itself can't be the same: tokens, salts, the log's key, a batch's witness, and
// everything that is hashed or signed from those. Only that it is there is compared.
const ITS_OWN = new Set(["witness", "signed", "token", "salt", "hash", "prevHash", "root", "roots", "signature", "publicKey", "key", "path", "proof", "leaf", "nodes", "consistency"]);
const comparable = (value: unknown, name = ""): unknown => {
  if (value !== null && value !== undefined && ITS_OWN.has(name)) return `its own ${name}`;
  if (name === "phone" && typeof value === "string") return "a salted phone";
  if (name === "details" && typeof value === "string") return comparable(JSON.parse(value));
  if (Array.isArray(value)) return value.map((v) => comparable(v));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, comparable(v, k)]));
  return value;
};

// One day at an office, asked of either. Every answer is noted, by what was asked.
async function day(ask: Ask, { admin, desk, phoneKeys, other }: Record<"admin" | "desk" | "phoneKeys" | "other", DeviceKeys>) {
  clock = T0;
  const notes: [string, unknown][] = [];
  const note = async (what: string, said: Promise<Said>) => {
    const { status, body, tag } = await said;
    notes.push([what, comparable({ status, body, tagged: tag !== null })]);
    return { status, body, tag };
  };
  const asAdmin = async (method: Method, url: string, body?: unknown, keys = admin) =>
    ask(method, url, body, { "x-qg-time": String(clock), "x-qg-signature": await keys.sign(adminMessage(method, url, clock, body)) });
  const signedBy = async (what: "log" | "data" | "erase", deviceId: string, keys = phoneKeys) => ({
    "x-qg-time": String(clock),
    "x-qg-signature": await keys.sign(ownMessage(what, deviceId, clock)),
  });

  await note("health", ask("GET", "/api/health"));
  await note("no rules", ask("GET", "/api/registry"));
  await note("no such address", ask("GET", "/api/nothing"));

  // In the page nobody needs a code; the real server is asked from its own computer.
  const claimed = await ask("POST", "/api/admin/claim", { publicKey: admin.publicKey });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  await note("not the admin", asAdmin("GET", "/api/admin/verifiers", undefined, other));
  const hired = await note("a verifier", asAdmin("POST", "/api/admin/verifiers", { verifierId: "gate", name: "Gate", organisation: "Site A" }));
  await note("the same again", asAdmin("POST", "/api/admin/verifiers", { verifierId: "gate", name: "Gate", organisation: "Site A" }).then((r) => ({ ...r, body: r.status })));
  const me = { authorization: `Bearer ${hired.body.token}` };
  await note("who am I", ask("GET", "/api/me", undefined, me));
  await note("who is this", ask("GET", "/api/me", undefined, { authorization: "Bearer nobody" }));
  await note("its key", ask("POST", "/api/me/key", { publicKey: desk.publicKey }, me));

  const rules: Registry = {
    version: 1,
    issuedAt: T0,
    zones: [SITE],
    verifiers: [{ verifierId: "gate", name: "Gate", organisation: "Site A", purposes: [PURPOSE], publicKey: desk.publicKey, expiresAt: T0 + 86_400 }],
    policy: DEFAULT_POLICY,
  };
  const published = await note("publish", ask("POST", "/api/registry", await signRegistry(admin, rules)));
  assert.equal(published.status, 200, JSON.stringify(published.body));
  await note("an old edition", ask("POST", "/api/registry", await signRegistry(admin, rules)));
  await note("edition 1", ask("GET", "/api/registry/1"));
  await note("edition 9", ask("GET", "/api/registry/9"));

  const phone = new ProverDevice(phoneKeys, prove);
  const { deviceId } = phone;
  const atDevice = `/api/devices/${deviceId}`;
  await note("a phone", ask("POST", "/api/devices", { publicKey: phone.publicKey }));
  let nonce = 7_000n; // the same in both days
  const question = async (about: Parameters<typeof questionFrom>[3] = {}) => {
    const { queryId: _, verifierId: __, ...body } = queryToJson(await questionFrom({ verifierId: "gate", keys: desk }, deviceId, clock, { nonce: (nonce += 1n), ...about }));
    return body;
  };
  await note("without permission", ask("POST", "/api/queries", await question(), me));
  await note("permission", ask("POST", "/api/consents", await phone.consent("gate", "grant", T0)));
  await note("phones", ask("GET", "/api/devices", undefined, me));

  walk(phone, T0, T0 + 300, 30, 20);
  clock = T0 + 310;
  const batch = await phone.closeBatch();
  const sent = await note("a batch", ask("POST", "/api/commitments", batch));
  phone.accepted(batch.root, sent.body.seq, sent.body.late);
  await note("the batch again", ask("POST", "/api/commitments", batch));

  clock = T0 + 400;
  await note("another purpose", ask("POST", "/api/queries", await question({ purpose: "Marketing" }), me));
  const asked = await note("a question", ask("POST", "/api/queries", await question(), me));
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const inboxHeaders = { "x-qg-time": String(clock), "x-qg-signature": await phone.inboxSignature(clock) };
  const inbox = await note("inbox", ask("GET", `${atDevice}/inbox`, undefined, inboxHeaders));
  await note("somebody else's inbox", ask("GET", `${atDevice}/inbox`, undefined, { ...inboxHeaders, "x-qg-signature": await other.sign("x") }));
  const answers = await phone.respond(queryFromJson(inbox.body.queries[0]), SITE);
  await note("the answer", ask("POST", "/api/responses", answers));
  await note("the answer again", ask("POST", "/api/responses", answers));

  const results = await note("results", ask("GET", "/api/queries", undefined, me));
  assert.equal(results.body.queries[0].state, "proved", JSON.stringify(results.body.queries[0].state));
  await note("nothing new", ask("GET", "/api/queries", undefined, { ...me, "if-none-match": results.tag! }));
  const { queryId } = results.body.queries[0];
  await note("where it is recorded", ask("GET", `/api/queries/${queryId}/log`, undefined, me));
  await note("nobody's question", ask("GET", `/api/queries/${"0".repeat(64)}/log`, undefined, me));
  await note("the record", ask("GET", "/api/log"));
  await note("my history", ask("GET", "/api/me/audit", undefined, me));
  await note("everybody's history", asAdmin("GET", "/api/admin/audit?after=0"));

  await note("a site screen", ask("POST", "/api/sites", { publicKey: other.publicKey, name: "Door" }));
  await note("site screens", asAdmin("GET", "/api/admin/sites"));

  await note("headcounts", ask("GET", "/api/headcounts", undefined, me));
  await note("no such headcount", ask("GET", `/api/headcounts/${"A".repeat(42)}`, undefined, me));

  await note("my data", ask("GET", `${atDevice}/data`, undefined, await signedBy("data", deviceId)));
  await note("my log", ask("GET", `${atDevice}/log`, undefined, await signedBy("log", deviceId)));
  await note("not my data", ask("GET", `${atDevice}/data`, undefined, await signedBy("data", deviceId, other)));
  await note("erase me", ask("POST", `${atDevice}/erase`, {}, await signedBy("erase", deviceId)));
  await note("back again", ask("POST", "/api/devices", { publicKey: phone.publicKey }));

  await note("a new token", asAdmin("POST", "/api/admin/verifiers/gate/token", {}));
  await note("the old one", ask("GET", "/api/me", undefined, me));
  await note("closed", asAdmin("POST", "/api/admin/verifiers/gate/close", {}));
  await note("verifiers", asAdmin("GET", "/api/admin/verifiers"));
  return notes;
}

test("the same requests get the same answers from the server in the page", async () => {
  const [admin, desk, phoneKeys, other] = await Promise.all(Array.from({ length: 4 }, () => createDeviceKeys()));
  const who = { admin, desk, phoneKeys, other };
  const [one, two] = [await day(real(), who), await day(inPage(), who)];
  for (const [i, [what, said]] of one.entries()) assert.deepEqual(two[i], [what, said], what);
  assert.ok(one.length > 40);
});

// ---------------- the one that is kept ----------------

// A browser: its storage, and its lock, for as many tabs as open it.
function browser() {
  const storage = memoryStorage();
  let last: Promise<unknown> = Promise.resolve();
  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
  return { storage, tab: () => keptServer(storage, alone, () => T0).call };
}

test("what one tab does, the others see, and so does the next visit", async () => {
  const { tab } = browser();
  const [a, b] = [tab(), tab()];
  const phones = await Promise.all(Array.from({ length: 8 }, () => createDeviceKeys()));
  const { publicKey } = await createDeviceKeys();
  assert.equal((await a("POST", "/api/admin/claim", { body: { publicKey } })).status, 200);
  const made = await Promise.all(phones.map((p, i) => [a, b][i % 2]("POST", "/api/devices", { body: { publicKey: p.publicKey } })));
  assert.deepEqual(made.map((r) => r.status), phones.map(() => 201));
  const later = tab();
  for (const call of [a, b, later]) {
    assert.equal((await call<{ authorizer: string }>("GET", "/api/registry")).body.authorizer, publicKey);
  }
});

test("a change that couldn't be kept didn't happen", async () => {
  const { storage, tab } = browser();
  const call = tab();
  const { publicKey } = await createDeviceKeys();
  const { writeAll } = storage;
  storage.writeAll = async () => {
    throw new Error("the disk is full");
  };
  await assert.rejects(call("POST", "/api/admin/claim", { body: { publicKey } }), /disk/);
  storage.writeAll = writeAll;
  assert.equal((await call<{ authorizer: string | null }>("GET", "/api/registry")).body.authorizer, null);
  assert.equal((await call("POST", "/api/admin/claim", { body: { publicKey } })).status, 200);
});
