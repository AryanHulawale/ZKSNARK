// Site codes: what a site's screen shows, what a phone seals after scanning one, and what
// anybody can check about it later.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { SiteScreens } from "../packages/core/src/siteScreens.ts";
import {
  blankWitness,
  CODE_ARRIVAL_SECONDS,
  codeHolds,
  codeInWindow,
  isSiteCode,
  makeSiteCode,
  scannedCode,
  sealCode,
  siteCodeFrom,
  siteCodeLink,
  slotAt,
  SLOT_SECONDS,
  witnessOf,
} from "../packages/core/src/siteCode.ts";

const T0 = 1_766_300_010; // the start of a slot

test("a site's code is good for its zone and its half minute, and only under the site's key", async () => {
  const [site, stranger] = [await createDeviceKeys(), await createDeviceKeys()];
  const code = await makeSiteCode(site, "lecture-hall", T0 + 7);
  assert.deepEqual([code.zoneId, code.slot], ["lecture-hall", T0 / SLOT_SECONDS]);
  assert.equal(await isSiteCode(site.publicKey, code), true);
  assert.equal(await isSiteCode(stranger.publicKey, code), false);
  assert.equal(await isSiteCode(site.publicKey, { ...code, zoneId: "library" }), false);
  assert.equal(await isSiteCode(site.publicKey, { ...code, slot: code.slot + 1 }), false);
  assert.deepEqual([slotAt(T0), slotAt(T0 + 29), slotAt(T0 + 30)], [code.slot, code.slot, code.slot + 1]);
});

test("a code survives the trip through a QR link, and anything else read by a camera is refused", async () => {
  const code = await makeSiteCode(await createDeviceKeys(), "lecture-hall", T0);
  const link = siteCodeLink("https://192.168.1.5:3000", code);
  assert.ok(link.startsWith("https://192.168.1.5:3000/phone#site="));
  assert.ok(link.length < 200, `${link.length} characters`);
  assert.deepEqual(siteCodeFrom(link), code);
  assert.deepEqual(siteCodeFrom(link.slice(link.indexOf("#"))), code, "only what follows the address");
  assert.deepEqual(siteCodeFrom(`  ${link}\n`), code, "pasted with spaces around it");
  for (const junk of ["", "https://example.com", "/phone#site=", "/phone#site=hall.12", "/phone#site=hall.x.abc", "/phone#site=Hall.12.abc", `${link}.more`, link.replace("site=", "sight=")]) {
    assert.equal(siteCodeFrom(junk), undefined, junk);
  }
});

test("a witness gives away nothing, and opens to one code only", async () => {
  const code = await makeSiteCode(await createDeviceKeys(), "lecture-hall", T0);
  const [first, second] = [await sealCode(code), await sealCode(code)];
  assert.notEqual(first.witness, second.witness, "sealed twice, it looks different");
  for (const w of [first.witness, blankWitness()]) assert.match(w, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(blankWitness(), blankWitness());
  assert.equal(await witnessOf(first.code), first.witness);
  for (const change of [{ slot: code.slot + 1 }, { zoneId: "library" }, { code: `${code.code}A` }, { salt: second.code.salt }]) {
    assert.notEqual(await witnessOf({ ...first.code, ...change }), first.witness, JSON.stringify(change));
  }
});

test("a code counts for a question if its half minute touches the question's window", () => {
  const slot = slotAt(T0); // T0 to T0 + 29
  assert.equal(codeInWindow(slot, { tStart: T0 - 100, tEnd: T0 + 100 }), true);
  assert.equal(codeInWindow(slot, { tStart: T0 + 29, tEnd: T0 + 100 }), true);
  assert.equal(codeInWindow(slot, { tStart: T0 + 30, tEnd: T0 + 100 }), false);
  assert.equal(codeInWindow(slot, { tStart: T0 - 100, tEnd: T0 }), true);
  assert.equal(codeInWindow(slot, { tStart: T0 - 100, tEnd: T0 - 1 }), false);
});

test("an opened code holds for a zone, a time and a batch only if every part of it fits", async () => {
  const [site, stranger] = [await createDeviceKeys(), await createDeviceKeys()];
  const zone = { zoneId: "lecture-hall", siteKey: site.publicKey };
  const window = { tStart: T0 - 600, tEnd: T0 + 600 };
  const scan = async (keys = site, about = zone.zoneId, at = T0) => {
    const { code, witness } = await sealCode({ ...(await makeSiteCode(keys, about, at)), zoneId: zone.zoneId });
    const opened = { root: "1", slot: code.slot, code: code.code, salt: code.salt };
    return { opened, batch: { witness, tTo: at + 5 } };
  };
  const { opened, batch } = await scan();
  assert.equal(await codeHolds(zone, window, opened, batch), true);

  const no = async (why: string, o = opened, b: { witness: string; tTo: number } = batch, w = window, z = zone) => assert.equal(await codeHolds(z, w, o, b), false, why);
  await no("a batch sealed without a code", opened, { ...batch, witness: blankWitness() });
  await no("another salt", { ...opened, salt: (await scan()).opened.salt });
  await no("another zone", opened, batch, window, { ...zone, zoneId: "library" });
  await no("a site that has a new key", opened, batch, window, { ...zone, siteKey: stranger.publicKey });
  await no("another time", opened, batch, { tStart: T0 + 60, tEnd: T0 + 600 });
  const forged = await scan(stranger);
  await no("a code the site never made", forged.opened, forged.batch);
  const elsewhere = await scan(site, "library");
  await no("a code from the site's other zone, sealed as this one's", elsewhere.opened, elsewhere.batch);
  for (const [tTo, fits] of [[T0 - 61, false], [T0 - 60, true], [T0 + CODE_ARRIVAL_SECONDS + 60, true], [T0 + CODE_ARRIVAL_SECONDS + 61, false]] as const) {
    assert.equal(await codeHolds(zone, window, opened, { ...batch, tTo }), fits, `a batch that ends ${tTo - T0} s from the code's time`);
  }
});

test("a phone takes a scanned code only if the zone's site made it, and just now", async () => {
  const [site, stranger] = [await createDeviceKeys(), await createDeviceKeys()];
  const hall = { zoneId: "lecture-hall", name: "Lecture hall", lat: 18.922, lon: 72.835, radiusMetres: 100, siteKey: site.publicKey };
  const zones = [hall, { ...hall, zoneId: "library", name: "Library", siteKey: undefined }];
  const link = async (keys: typeof site, zoneId = "lecture-hall") => siteCodeLink("http://localhost:5173", await makeSiteCode(keys, zoneId, T0));
  const good = await link(site);
  const taken = await scannedCode(good, zones, T0 + 20);
  assert.ok("code" in taken);
  assert.deepEqual([taken.zone, taken.code], [hall, siteCodeFrom(good)]);

  assert.deepEqual(await scannedCode("https://example.com/menu", zones, T0), { problem: "no-code" });
  assert.deepEqual(await scannedCode(await link(site, "car-park"), zones, T0), { problem: "unknown-zone" });
  assert.deepEqual(await scannedCode(await link(site, "library"), zones, T0), { problem: "unknown-zone" }, "a zone without a site key uses no codes");
  assert.deepEqual(await scannedCode(await link(stranger), zones, T0), { problem: "not-genuine" });
  // It has to be at the server three minutes after its half minute began, so there must be time left.
  for (const [now, ok] of [[T0 - 60, true], [T0 - 61, false], [T0 + 150, true], [T0 + 151, false]] as const) {
    assert.equal("code" in (await scannedCode(good, zones, now)), ok, `${now - T0} s`);
  }
  assert.deepEqual(await scannedCode(good, zones, T0 + 151), { problem: "too-old" });
});

test("site screens wait for the authorizer an hour after they were last heard from", () => {
  const screens = new SiteScreens();
  screens.heard("key-a", "Front gate", T0);
  screens.heard("key-b", "Library", T0 + 10);
  screens.heard("key-a", "Main gate", T0 + 20);
  assert.deepEqual(screens.list(T0 + 30), [
    { publicKey: "key-a", name: "Main gate", at: T0 + 20 },
    { publicKey: "key-b", name: "Library", at: T0 + 10 },
  ]);
  assert.deepEqual(screens.list(T0 + 3609).map((s) => s.publicKey), ["key-a", "key-b"]);
  assert.deepEqual(screens.list(T0 + 3610).map((s) => s.publicKey), ["key-a"]);
  for (let i = 0; i < 60; i += 1) screens.heard(`spam-${i}`, "x", T0 + 100 + i);
  assert.equal(screens.list(T0 + 200).length, 50, "a flood pushes out the oldest, and takes no more room");
  assert.equal(screens.list(T0 + 200)[0].publicKey, "spam-59");
});
