// The authorizer on the server: how a key becomes the authorizer's, what it takes to
// publish a registry, verifier accounts, and signed admin requests. No proofs here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { verifyAudit } from "../packages/core/src/audit.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { adminMessage } from "../packages/core/src/protocol.ts";
import { DEFAULT_POLICY, signRegistry } from "../packages/core/src/registry.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { DAY, openOffice, questionFrom, SITE, T0 } from "./helpers.ts";

function world() {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const server = new Server({ now: () => clock, store: new SqliteStore(db) });
  return { server, db, at: (t: number) => void (clock = t) };
}

const no = (reason: string) => ({ ok: false, reason });

// ---------------- setup ----------------

test("a setup code makes the admin's key the authorizer, once and within 15 minutes", async () => {
  const { server, at } = world();
  const [first, second] = [await createDeviceKeys(), await createDeviceKeys()];
  assert.equal(await server.authorizer(), undefined);
  assert.deepEqual(await server.claim("qga_guess", first.publicKey), no("bad-code"));
  const code = await server.newSetupCode();
  assert.match(code, /^qga_[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(await server.claim(code, first.publicKey), { ok: true });
  assert.equal(await server.authorizer(), first.publicKey);
  assert.deepEqual(await server.claim(code, second.publicKey), no("bad-code"), "used up");
  const late = await server.newSetupCode();
  at(T0 + 15 * 60 + 1);
  assert.deepEqual(await server.claim(late, second.publicKey), no("bad-code"), "run out");
  assert.equal(await server.authorizer(), first.publicKey);
  await assert.rejects(server.claim(await server.newSetupCode(), "not-a-key"), /public key/);
});

test("the server keeps only a hash of the setup code", async () => {
  const { server, db } = world();
  const code = await server.newSetupCode();
  const [row] = db.prepare("SELECT * FROM setup_code").all();
  assert.ok(!JSON.stringify(row).includes(code.slice(4)));
  assert.deepEqual(await server.claim(String(row.code_hash), (await createDeviceKeys()).publicKey), no("bad-code"));
});

// ---------------- publishing ----------------

test("a registry counts only if it is sound, signed by the authorizer, and the next version", async () => {
  const { server } = world();
  const stranger = await createDeviceKeys();
  const early = await signRegistry(stranger, { version: 1, issuedAt: T0, policy: DEFAULT_POLICY, zones: [], verifiers: [] });
  assert.deepEqual(await server.publish(early), no("no-authorizer"));

  const office = await openOffice(server);
  assert.equal(await server.registry(), undefined);
  const tooSmall = await office.edition({ zones: [{ ...SITE, radiusMetres: 20 }] });
  const refused = await server.publish(tooSmall);
  assert.ok(!refused.ok && refused.reason === "bad-registry");
  assert.match(refused.problem ?? "", /Site A is smaller/);
  assert.deepEqual(await server.publish(await signRegistry(stranger, await office.edition())), no("bad-signature"));
  assert.deepEqual(await server.publish(await office.edition({ version: 2 })), no("not-next-version"));

  await office.publish();
  assert.deepEqual(await server.registry(), office.registry());
  assert.deepEqual(await server.publish(await office.edition({ version: 1, zones: [] })), no("not-next-version"), "two editions of one version");
});

test("a registry can only approve verifiers that have an account", async () => {
  const { server } = world();
  const office = await openOffice(server);
  const { publicKey } = await createDeviceKeys();
  const refused = await server.publish(
    await office.edition({ verifiers: [{ verifierId: "nobody-here", name: "Nobody", organisation: "None", purposes: ["Attendance"], publicKey, expiresAt: T0 + DAY }] }),
  );
  assert.ok(!refused.ok && refused.reason === "bad-registry");
  assert.match(refused.problem ?? "", /nobody-here.*account/);
});

test("a new authorizer starts without a registry, and carries on the version numbers", async () => {
  const { server } = world();
  const old = await openOffice(server);
  await old.publish();
  await old.publish();
  assert.equal(await server.superseded(), undefined);
  const next = await createDeviceKeys();
  assert.deepEqual(await server.claim(await server.newSetupCode(), next.publicKey), { ok: true });
  assert.equal(await server.registry(), undefined, "the old authorizer's rules no longer count");
  assert.deepEqual(await server.superseded(), old.registry(), "but the new one can start from them");
  assert.deepEqual(await server.publish(await old.edition()), no("bad-signature"));
  const edition = await signRegistry(next, { ...old.registry(), version: 3 });
  assert.deepEqual(await server.publish(edition), { ok: true });
  assert.deepEqual(await server.registry(), edition);
  assert.equal(await server.superseded(), undefined);
  // An answer was judged by the rules of its day, so every edition stays readable, with who signed it.
  assert.deepEqual(await server.edition(2), { registry: old.registry(), authorizer: old.authorizer.publicKey });
  assert.deepEqual(await server.edition(3), { registry: edition, authorizer: next.publicKey });
  assert.equal(await server.edition(4), undefined);
});

// ---------------- accounts ----------------

test("a verifier's key waits with its account until the authorizer approves it", async () => {
  const { server } = world();
  const office = await openOffice(server);
  const token = await server.createVerifier("site-a-desk", "Site A desk", "Site A");
  const keys = await createDeviceKeys();
  assert.deepEqual(await server.submitKey("site-a-desk", keys.publicKey), { ok: true });
  const me = await server.verifierForToken(token);
  assert.deepEqual(me, { verifierId: "site-a-desk", name: "Site A desk", organisation: "Site A", createdAt: T0, publicKey: keys.publicKey, keyAt: T0, closedAt: null });
  await office.publish();
  assert.deepEqual(await server.ask(await questionFrom({ verifierId: "site-a-desk", keys }, "AAAAAAAAAAAAAAAAAAAAAA", T0)), no("not-approved"));
  assert.deepEqual(await server.submitKey("nobody", keys.publicKey), no("unknown-verifier"));
  await assert.rejects(server.submitKey("site-a-desk", "junk"), /public key/);
});

test("a new token locks the old one out", async () => {
  const { server } = world();
  const old = await server.createVerifier("site-a-desk", "Site A desk");
  const token = await server.renewToken("site-a-desk");
  assert.match(token, /^qgv_[A-Za-z0-9_-]{43}$/);
  assert.equal(await server.verifierForToken(old), undefined);
  assert.equal((await server.verifierForToken(token))?.verifierId, "site-a-desk");
  await assert.rejects(server.renewToken("nobody"), /no verifier nobody/);
});

test("an account's organisation takes the spelling already in use, so it can't get a budget of its own", async () => {
  const { server } = world();
  await server.createVerifier("desk", "Desk", "Site A");
  await server.createVerifier("gate", "Gate", "  site  a ");
  await server.createVerifier("alone", "Alone");
  assert.deepEqual((await server.verifiers()).map((v) => [v.verifierId, v.organisation]), [["alone", "Alone"], ["desk", "Site A"], ["gate", "Site A"]]);
  await assert.rejects(server.createVerifier("other", "Other", "two\nlines"), /organisation/);
});

// ---------------- admin requests ----------------

test("an admin request must be signed by the authorizer, for exactly this request, in the last minute", async () => {
  const { server, at } = world();
  const stranger = await createDeviceKeys();
  const sign = async (keys: { sign(m: string): Promise<string> }, change: object = {}) => {
    const r = { method: "POST", url: "/api/admin/verifiers", time: T0, body: { verifierId: "x" } as unknown, ...change };
    return { ...r, signature: await keys.sign(adminMessage(r.method, r.url, r.time, r.body)) };
  };
  assert.equal(await server.isAuthorizer(await sign(stranger)), false, "nobody is the authorizer yet");
  const { authorizer } = await openOffice(server);
  const good = await sign(authorizer);
  assert.equal(await server.isAuthorizer(good), true);
  assert.equal(await server.isAuthorizer(await sign(stranger)), false);
  for (const change of [{ method: "GET" }, { url: "/api/admin/audit" }, { time: T0 + 1 }, { body: { verifierId: "y" } }, { body: undefined }]) {
    assert.equal(await server.isAuthorizer({ ...good, ...change }), false, JSON.stringify(change));
  }
  at(T0 + 60);
  assert.equal(await server.isAuthorizer(good), true);
  at(T0 + 61);
  assert.equal(await server.isAuthorizer(good), false);
});

// ---------------- the audit log ----------------

test("the log records the authorizer and each edition, and checks out as one chain", async () => {
  const { server } = world();
  const office = await openOffice(server);
  await office.hire("site-a-desk", "Site A");
  const log = await server.audit();
  assert.deepEqual(log.map((e) => e.type), ["authorizer", "registry"]);
  assert.deepEqual(JSON.parse(log[0].details), { publicKey: office.authorizer.publicKey });
  assert.equal(JSON.parse(log[1].details).signature, office.registry().signature);
  assert.equal((await verifyAudit(log)).ok, true);
  assert.deepEqual((await server.audit(1)).map((e) => e.seq), [2]);
});
