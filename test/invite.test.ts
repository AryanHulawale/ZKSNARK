// Invitations: how a dashboard learns whose phone it is, without the server learning it too.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { consentMessage, signConsent } from "../packages/core/src/consent.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { idOf, inviteFrom, inviteLink, isTaken, newCode, takenBy, takeUp } from "../packages/core/src/invite.ts";
import { ownMessage } from "../packages/core/src/protocol.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { openOffice, T0 } from "./helpers.ts";

const DESK = "site-a-security";
const PHONE = "AAAAAAAAAAAAAAAAAAAAAA";

test("a link carries an invitation after its #, and gives it back", () => {
  const invite = { verifierId: DESK, code: newCode() };
  assert.match(invite.code, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(newCode(), invite.code);
  const link = inviteLink("https://guard.example/phone", invite);
  assert.equal(link, `https://guard.example/phone#invite=${DESK}.${invite.code}`);
  assert.deepEqual(inviteFrom(link), invite);
  assert.deepEqual(inviteFrom(` ${link}\n`), invite, "as somebody pastes it");
  const inSpace = inviteLink(`https://guard.example/phone#space=${PHONE}`, invite);
  assert.deepEqual(inviteFrom(inSpace), invite, "with the space it is in");
  for (const bad of ["", "https://guard.example/phone", link.slice(0, -1), `${link}x`, link.replace(DESK, "Site A"), link.replace("#invite", "#site")]) {
    assert.equal(inviteFrom(bad), undefined, bad);
  }
});

test("a dashboard can tell which of its invitations a phone took up, and that this phone did", async () => {
  const [asha, bilal] = [newCode(), newCode()];
  const byId = async (...codes: string[]) => new Map(await Promise.all(codes.map(async (code) => [await idOf(code), code] as const)));
  const both = await byId(bilal, asha);
  const taken = await takeUp(asha, PHONE);
  assert.ok(isTaken(taken));
  assert.equal(await takenBy(taken, PHONE, both), asha);
  assert.equal(await takenBy(taken, PHONE, await byId(bilal)), undefined, "not one of these");
  assert.equal(await takenBy(taken, "BBBBBBBBBBBBBBBBBBBBBA", both), undefined, "passed on by another phone");
  const [id] = taken.split(".");
  const other = (await takeUp(bilal, PHONE)).split(".")[1];
  assert.equal(await takenBy(`${id}.${other}`, PHONE, both), undefined, "put together from two");
  assert.ok(!taken.includes(asha.slice(0, 8)), "it doesn't give the code away");
  for (const bad of ["", id, `${id}.`, `${taken}x`, `${id} ${other}`]) assert.equal(isTaken(bad), false, bad);
});

test("a permission without an invitation reads as it always did; one with it signs that too", async () => {
  const plain = { deviceId: PHONE, verifierId: DESK, action: "grant", time: T0 } as const;
  assert.equal(consentMessage(plain), `queryguard/consent/v1\n${PHONE}\n${DESK}\ngrant\n${T0}`);
  const invite = await takeUp(newCode(), PHONE);
  assert.equal(consentMessage({ ...plain, invite }), `queryguard/consent/v2\n${PHONE}\n${DESK}\ngrant\n${T0}\n${invite}`);
});

async function world() {
  let clock = T0;
  const store = new SqliteStore(new DatabaseSync(":memory:"));
  const server = new Server({ now: () => clock, store });
  const office = await openOffice(server);
  await office.hire(DESK, "Site A");
  await office.hire("rival-desk", "Rival");
  const phone = await createDeviceKeys();
  await server.registerDevice(phone.publicKey);
  const list = async (verifierId = DESK) => (await server.phonesFor(verifierId)).devices.map((d) => [d.deviceId, d.invite]);
  return { server, phone, list, at: (t: number) => void (clock = t) };
}

test("the verifier that sent the invitation hears which one was taken up, and nobody else does", async () => {
  const { server, phone, list } = await world();
  const invite = await takeUp(newCode(), phone.deviceId);
  assert.deepEqual(await server.setConsent(await signConsent(phone, DESK, "grant", T0, invite)), { ok: true });
  await server.setConsent(await signConsent(phone, "rival-desk", "grant", T0));
  assert.deepEqual(await list(), [[phone.deviceId, invite]]);
  assert.deepEqual(await list("rival-desk"), [[phone.deviceId, null]]);
  const own = await server.phoneData({ deviceId: phone.deviceId, time: T0, signature: await phone.sign(ownMessage("data", phone.deviceId, T0)) });
  assert.ok("permissions" in own);
  assert.deepEqual(own.permissions.map((p) => p.invite), [undefined, invite], "its owner can see what the server has");
  const { entries } = await server.auditOf(DESK);
  assert.ok(!JSON.stringify(entries).includes(invite.split(".")[0]), "the log doesn't hold it");
});

test("an invitation lasts until the phone stops the verifier, or takes up another", async () => {
  const { server, phone, list, at } = await world();
  const [first, second] = [await takeUp(newCode(), phone.deviceId), await takeUp(newCode(), phone.deviceId)];
  const say = async (action: "grant" | "revoke", time: number, invite?: string) => {
    at(time);
    assert.deepEqual(await server.setConsent(await signConsent(phone, DESK, action, time, invite)), { ok: true });
  };
  await say("grant", T0, first);
  await say("grant", T0 + 1);
  assert.deepEqual(await list(), [[phone.deviceId, first]]);
  await say("grant", T0 + 2, second);
  assert.deepEqual(await list(), [[phone.deviceId, second]]);
  await say("revoke", T0 + 3);
  await say("grant", T0 + 4);
  assert.deepEqual(await list(), [[phone.deviceId, null]]);
});

test("the server takes an invitation only with a permission, in the right form, and as it was signed", async () => {
  const { server, phone, list } = await world();
  const invite = await takeUp(newCode(), phone.deviceId);
  assert.deepEqual(await server.setConsent(await signConsent(phone, DESK, "grant", T0, "Asha from 10A")), { ok: false, reason: "bad-invite" });
  assert.deepEqual(await server.setConsent(await signConsent(phone, DESK, "revoke", T0, invite)), { ok: false, reason: "bad-invite" });
  const signed = await signConsent(phone, DESK, "grant", T0, invite);
  const swapped = await takeUp(newCode(), phone.deviceId);
  for (const forged of [{ ...signed, invite: swapped }, { ...signed, invite: undefined }]) {
    assert.deepEqual(await server.setConsent(forged), { ok: false, reason: "bad-signature" });
  }
  assert.deepEqual(await list(), []);
});
