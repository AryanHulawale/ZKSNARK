// Accounts on the public website: what a password opens and what it doesn't, who may do what,
// and that the server can't use what it keeps.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keysFor, nameProblem, newPassword, openVault, passwordProblem, plainName, sealVault, type Vault } from "../packages/core/src/account.ts";
import { createDeviceKeys, keysFromPair } from "../packages/core/src/device.ts";
import { newKeyText, pairFromText } from "../packages/core/src/keyText.ts";
import { adminMessage } from "../packages/core/src/protocol.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { Spaces } from "../apps/api/src/spaces.ts";
import { organisation, PASSWORD, passwordFor, sendTo, sessionOf, signInAs, storage } from "./organisations.ts";

const folder = mkdtempSync(path.join(tmpdir(), "qg-accounts-"));
const copies: Spaces[] = [];
let n = 0;
const copy = (keep: ReturnType<typeof storage>["keep"]) => {
  const made = new Spaces({ folder: path.join(folder, String(n++)), keep });
  copies.push(made);
  return made;
};
after(async () => {
  for (const c of copies) c.close();
  rmSync(folder, { recursive: true, force: true });
  await shutdown();
});

const NEXT = "another long password";
const forUser = async (name: string, role: "admin" | "verifier" = "verifier") => ({ name, role, verifierId: role === "admin" ? null : `${name}-desk`, ...(await passwordFor(name)) });

test("a vault opens with its own name and password only", async () => {
  const vault: Vault = { role: "admin", key: "qgk_secret" };
  const keys = await keysFor("Asha@Example.com ", PASSWORD);
  const sealed = await sealVault("asha@example.com", keys, vault);
  assert.deepEqual(await openVault("ASHA@example.com", await keysFor("asha@example.com", PASSWORD), sealed), vault, "however the name is typed");
  assert.ok(!sealed.includes("secret"));
  await assert.rejects(openVault("asha@example.com", await keysFor("asha@example.com", NEXT), sealed), /password/);
  await assert.rejects(openVault("ravi", keys, sealed), /password/, "it can't be given to somebody else");
  assert.notEqual((await keysFor("ravi", PASSWORD)).auth, keys.auth, "two people with one password send different things");
});

test("names and passwords that won't do are turned down", () => {
  for (const good of ["asha", "a.b-c_1", "asha@example.com", " Asha "]) assert.equal(nameProblem(good), undefined, good);
  for (const bad of ["", "ab", "-asha", "asha k", "<asha>", "a".repeat(65)]) assert.ok(nameProblem(bad), bad);
  for (const bad of ["short", "password1234", "1234567890", "aaaaaaaaaaaa", "asha@example.com"]) assert.ok(passwordProblem(bad, "asha@example.com"), bad);
  assert.equal(passwordProblem(PASSWORD, "asha"), undefined);
  assert.equal(plainName(" ASHA "), "asha");
});

test("one admin goes on in another browser with the same password, and with the same key", async () => {
  const { keep } = storage();
  const [here, elsewhere] = [copy(keep), copy(keep)];
  const key = await newKeyText();
  const reply = await sendTo(here, {})("/api/account/sign-up", { name: "asha", organisation: "Asha Ltd", ...(await newPassword("asha", PASSWORD, { role: "admin", key })) });
  assert.equal(reply.status, 201);
  const { space } = reply.body.me as { space: string };
  const { publicKey } = await keysFromPair(await pairFromText(key));
  assert.equal((await sendTo(here, { space, session: sessionOf(reply) })("/api/admin/claim", { publicKey })).status, 200);

  const second = await signInAs(elsewhere, "asha");
  assert.equal(second.status, 200);
  const vault = await openVault("asha", await keysFor("asha", PASSWORD), String(second.body.vault));
  assert.deepEqual(vault, { role: "admin", key });
  const admin = await keysFromPair(await pairFromText((vault as { key: string }).key));
  const time = Math.floor(Date.now() / 1000);
  const signature = await admin.sign(adminMessage("GET", "/api/admin/verifiers", time, undefined));
  const asked = await elsewhere.answer({ method: "GET", url: "/api/admin/verifiers", headers: { cookie: `qg_organisation=${space}; qg_session=${sessionOf(second)}`, "x-qg-time": String(time), "x-qg-signature": signature } });
  assert.equal(asked.status, 200);
  assert.equal((await signInAs(elsewhere, "ASHA ")).status, 200, "and in a third");
});

test("the storage holds nothing that signs anybody in", async () => {
  const { keep, kept } = storage();
  const spaces = copy(keep);
  const one = await organisation(spaces, "asha");
  const everything = [...kept.values()].map((v) => Buffer.from(v.data).toString()).join("\n");
  const { auth } = await passwordFor("asha");
  for (const secret of [PASSWORD, auth, one.session.split(".")[1], "qgk_test"]) assert.ok(!everything.includes(secret));
});

test("the session's cookie can't be read by a page, sent from another website, or sent in the clear", async () => {
  const { keep } = storage();
  const reply = await sendTo(copy(keep), {})("/api/account/sign-up", { name: "asha", organisation: "A", ...(await passwordFor("asha")) });
  for (const rule of ["HttpOnly", "SameSite=Strict", "Secure", "Path=/api"]) assert.ok(String(reply.headers["set-cookie"]).includes(rule), rule);
  const form = await copy(keep).answer({ method: "POST", url: "/api/account/sign-out", headers: { "content-type": "text/plain" }, body: Buffer.from("{}") });
  assert.equal(form.status, 400, "a form on another website can't ask either");
});

test("a username is one person's", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const one = await organisation(spaces, "asha");
  const again = await sendTo(spaces, {})("/api/account/sign-up", { name: "asha", organisation: "B", ...(await passwordFor("asha")) });
  assert.deepEqual([again.status, again.body.error], [409, "name-taken"]);
  assert.equal((await one.ask("/api/account/users", await forUser("asha"))).status, 409);
  assert.deepEqual((await one.ask("/api/account/users/free", { name: "asha" })).body, { free: false });
  assert.deepEqual((await one.ask("/api/account/users/free", { name: "ravi" })).body, { free: true });
});

test("two at once for one username: one gets it", async () => {
  const { keep } = storage();
  const given = { name: "asha", organisation: "A", ...(await passwordFor("asha")) };
  const replies = await Promise.all([copy(keep), copy(keep), copy(keep)].map((c) => sendTo(c, {})("/api/account/sign-up", given)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [201, 409, 409]);
});

test("ten wrong passwords shut an account for a quarter of an hour, also for the right one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { keep } = storage();
  const spaces = copy(keep);
  await organisation(spaces, "asha");
  const wrong = (await passwordFor("asha", NEXT)).auth;
  const right = (await passwordFor("asha")).auth;
  const go = (auth: string, address: string) => sendTo(spaces, { address })("/api/account/sign-in", { name: "asha", auth });
  for (let i = 0; i < 10; i++) assert.equal((await go(wrong, `192.0.2.${i}`)).status, 401);
  assert.deepEqual([(await go(right, "192.0.2.99")).status, (await go(right, "192.0.2.99")).body.error], [429, "shut"]);
  t.mock.timers.tick(16 * 60 * 1000);
  assert.equal((await go(right, "192.0.2.99")).status, 200);
  assert.equal((await signInAs(spaces, "nobody-here")).body.error, "wrong-password", "it doesn't say that there's no such user");
});

test("a user's place is their own: what each role may do", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const [one, other] = [await organisation(spaces, "asha"), await organisation(spaces, "olga")];
  assert.equal((await one.ask("/api/account/users", await forUser("ravi"))).status, 201);
  assert.equal((await one.ask("/api/account/users", await forUser("meera", "admin"))).status, 201);
  assert.deepEqual(((await one.ask("/api/account/users")).body.users as { name: string }[]).map((u) => u.name), ["asha", "ravi", "meera"]);

  const ravi = await signInAs(spaces, "ravi");
  assert.deepEqual([ravi.status, (ravi.body.me as { role: string }).role], [200, "verifier"]);
  const asRavi = sendTo(spaces, { space: one.space, session: sessionOf(ravi) });
  assert.equal((await asRavi("/api/account/users")).status, 403);
  assert.equal((await asRavi("/api/account/users", await forUser("friend"))).status, 403);
  assert.equal((await asRavi("/api/account/users/remove", { name: "asha" })).status, 403);
  assert.equal((await asRavi("/api/admin/verifiers")).status, 401);

  const asMeera = sendTo(spaces, { space: one.space, session: sessionOf(await signInAs(spaces, "meera")) });
  assert.equal((await asMeera("/api/account/users")).status, 200);

  for (const [what, given] of [["reset", { name: "ravi", ...(await passwordFor("ravi", NEXT)) }], ["remove", { name: "ravi" }]] as const) {
    await other.ask(`/api/account/users/${what}`, given);
    assert.equal((await signInAs(spaces, "ravi")).status, 200, `another organisation's admin can't ${what} them`);
  }
  const bad = { ...(await forUser("eve")), role: "owner" };
  assert.equal((await one.ask("/api/account/users", bad)).status, 400);
  assert.equal((await one.ask("/api/account/users", { ...(await forUser("eve")), verifierId: "../x" })).status, 400);
});

test("a removed user is out at once, everywhere, even with the admin's key still in the browser", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const one = await organisation(spaces, "asha");
  const keys = await createDeviceKeys();
  await one.ask("/api/admin/claim", { publicKey: keys.publicKey });
  await one.ask("/api/account/users", await forUser("meera", "admin"));
  const session = sessionOf(await signInAs(spaces, "meera"));
  const asMeera = async (c: Spaces) => {
    const time = Math.floor(Date.now() / 1000);
    const headers = { cookie: `qg_organisation=${one.space}; qg_session=${session}`, "x-qg-time": String(time), "x-qg-signature": await keys.sign(adminMessage("GET", "/api/admin/verifiers", time, undefined)) };
    return (await c.answer({ method: "GET", url: "/api/admin/verifiers", headers })).status;
  };
  assert.equal(await asMeera(spaces), 200);
  assert.equal((await one.ask("/api/account/users/remove", { name: "meera" })).status, 200);
  assert.deepEqual([await asMeera(spaces), await asMeera(copy(keep))], [401, 401]);
  assert.equal((await signInAs(spaces, "meera")).status, 401);
  assert.equal((await one.ask("/api/account/users/remove", { name: "asha" })).status, 409, "nobody removes themselves");
});

test("a new password signs every other browser out; signing out ends one", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const one = await organisation(spaces, "asha");
  const second = sendTo(spaces, { space: one.space, session: sessionOf(await signInAs(spaces, "asha")) });
  const third = sendTo(spaces, { space: one.space, session: sessionOf(await signInAs(spaces, "asha")) });
  await third("/api/account/sign-out", {});
  assert.equal((await third("/api/account/me")).body.me, null);
  assert.ok((await second("/api/account/me")).body.me);

  const next = await passwordFor("asha", NEXT);
  const wrong = await second("/api/account/password", { auth: next.auth, newAuth: next.auth, vault: next.vault });
  assert.equal(wrong.status, 401, "it takes the old one");
  const changed = await second("/api/account/password", { auth: (await passwordFor("asha")).auth, newAuth: next.auth, vault: next.vault });
  assert.equal(changed.status, 200);
  assert.equal((await one.ask("/api/account/me")).body.me, null);
  assert.ok((await sendTo(spaces, { space: one.space, session: sessionOf(changed) })("/api/account/me")).body.me);
  assert.deepEqual([(await signInAs(spaces, "asha")).status, (await signInAs(spaces, "asha", NEXT)).status], [401, 200]);
});

test("an admin gives somebody a new password", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const one = await organisation(spaces, "asha");
  await one.ask("/api/account/users", await forUser("ravi"));
  const before = sendTo(spaces, { space: one.space, session: sessionOf(await signInAs(spaces, "ravi")) });
  assert.equal((await one.ask("/api/account/users/reset", { name: "ravi", ...(await passwordFor("ravi", NEXT)) })).status, 200);
  assert.equal((await before("/api/account/me")).body.me, null);
  assert.deepEqual([(await signInAs(spaces, "ravi")).status, (await signInAs(spaces, "ravi", NEXT)).status], [401, 200]);
});

test("a deleted organisation leaves nothing behind", async () => {
  const { keep, kept } = storage();
  const spaces = copy(keep);
  const [one, other] = [await organisation(spaces, "asha"), await organisation(spaces, "olga")];
  await one.ask("/api/admin/claim", { publicKey: (await createDeviceKeys()).publicKey });
  await one.ask("/api/account/users", await forUser("ravi"));
  assert.equal((await one.ask("/api/account/organisation/delete", { auth: (await passwordFor("asha", NEXT)).auth })).status, 401);
  assert.equal((await one.ask("/api/account/organisation/delete", { auth: (await passwordFor("asha")).auth })).status, 200);
  assert.deepEqual([...kept.keys()].sort(), [`organisation:${other.space}`, "user:olga"]);
  const visitor = sendTo(spaces, { space: one.space });
  const phone = { publicKey: (await createDeviceKeys()).publicKey };
  assert.notEqual((await visitor("/api/devices", phone)).status, 201);
  assert.equal((await visitor("/api/devices", phone)).status, 404);
  assert.equal(kept.size, 2, "nor does a phone that was in it bring it back");
});
