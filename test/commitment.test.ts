import { test } from "node:test";
import assert from "node:assert/strict";
import { commitmentMessage, makeBatch, signCommitment, verifyCommitment } from "../packages/core/src/commitment.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { makeSiteCode, witnessOf } from "../packages/core/src/siteCode.ts";
import { checkReadings } from "../packages/core/src/integrity.ts";
import { hashLeaf, buildTree } from "../packages/core/src/merkle.ts";
import { TREE_DEPTH } from "../packages/core/src/params.ts";

// Three readings, deliberately out of time order.
const readings = [
  { lat: 108_921_984n, lon: 252_834_654n, t: 1_766_300_020 },
  { lat: 108_922_100n, lon: 252_834_700n, t: 1_766_300_000 },
  { lat: 108_922_300n, lon: 252_834_900n, t: 1_766_300_010 },
];

test("makeBatch salts every sample differently and commits to all of them in the root", async () => {
  const batch = await makeBatch(readings);
  const salts = batch.samples.map((s) => s.salt);
  assert.equal(new Set(salts).size, 3);
  assert.ok(salts.every((s) => s > 0n && s < 2n ** 248n));
  assert.equal(batch.tree.root, buildTree(batch.samples.map(hashLeaf), TREE_DEPTH).root);
});

test("makeBatch's time span runs from the earliest to the latest reading", async () => {
  const batch = await makeBatch(readings);
  assert.equal(batch.tFrom, 1_766_300_000);
  assert.equal(batch.tTo, 1_766_300_020);
});

test("makeBatch refuses an empty batch", async () => {
  await assert.rejects(makeBatch([]), /at least one/);
});

test("makeBatch runs the integrity checks, from the previous batch's last reading, with the clock flag given", async () => {
  assert.deepEqual((await makeBatch(readings)).integrity, checkReadings(readings));
  const farAway = { lat: 118_921_984n, lon: 252_834_654n, t: 1_766_299_990 }; // 10 degrees north, 10 s earlier
  const batch = await makeBatch(readings, { previous: farAway, clockOff: true });
  assert.deepEqual(batch.integrity, checkReadings(readings, farAway, true));
  assert.deepEqual([batch.integrity.jumps, batch.integrity.clockOff], [1, true]);
});

test("a reading taken at a remembered place is sealed at that place, but checked as the GPS gave it", async () => {
  const at = { lat: 108_922_000n, lon: 252_834_700n };
  const placed = readings.map((r) => ({ ...r, at }));
  const batch = await makeBatch(placed);
  assert.ok(batch.samples.every((s) => s.lat === at.lat && s.lon === at.lon));
  assert.equal(batch.tree.root, buildTree(batch.samples.map(hashLeaf), TREE_DEPTH).root);
  const jumpy = [placed[1], { ...placed[2], lat: 118_922_300n }]; // the GPS jumps ten degrees, the place stays
  assert.equal((await makeBatch(jumpy)).integrity.jumps, 1);
});

test("a batch with a site code carries the code's witness; any other carries one that looks the same", async () => {
  const code = await makeSiteCode(await createDeviceKeys(), "lecture-hall", 1_766_300_010);
  const [plain, coded] = [await makeBatch(readings), await makeBatch(readings, { code })];
  assert.equal(plain.code, undefined);
  assert.match(plain.witness, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(coded.witness.length, plain.witness.length);
  const { salt, ...sealed } = coded.code!;
  assert.deepEqual(sealed, code);
  assert.equal(await witnessOf({ ...code, salt }), coded.witness);
});

test("a signed commitment names the device, root, span, integrity counts and witness, and verifies with the device's key", async () => {
  const keys = await createDeviceKeys();
  const batch = await makeBatch(readings);
  const c = await signCommitment(keys, batch);
  assert.equal(c.deviceId, keys.deviceId);
  assert.equal(c.root, batch.tree.root.toString());
  assert.deepEqual([c.tFrom, c.tTo], [1_766_300_000, 1_766_300_020]);
  assert.deepEqual(c.integrity, batch.integrity);
  assert.equal(c.witness, batch.witness);
  assert.equal(await verifyCommitment(keys.publicKey, c), true);
  assert.ok(commitmentMessage(c).startsWith("queryguard/commitment/v3\n"));
  assert.equal("code" in c, false, "the code itself stays on the phone");
});

test("a commitment fails verification if its root, span, device, witness or any integrity count is changed", async () => {
  const keys = await createDeviceKeys();
  const c = await signCommitment(keys, await makeBatch(readings));
  assert.equal(await verifyCommitment(keys.publicKey, { ...c, root: "12345" }), false);
  assert.equal(await verifyCommitment(keys.publicKey, { ...c, tTo: c.tTo + 600 }), false);
  assert.equal(await verifyCommitment(keys.publicKey, { ...c, tFrom: c.tFrom - 600 }), false);
  assert.equal(await verifyCommitment(keys.publicKey, { ...c, deviceId: "AAAAAAAAAAAAAAAAAAAAAA" }), false);
  assert.equal(await verifyCommitment(keys.publicKey, { ...c, witness: "A".repeat(43) }), false);
  for (const change of [{ jumps: 1 }, { glides: 1 }, { coarse: 1 }, { tooPrecise: 1 }, { gaps: 1 }, { simulated: 1 }, { readings: 4 }, { clockOff: true }]) {
    assert.equal(await verifyCommitment(keys.publicKey, { ...c, integrity: { ...c.integrity, ...change } }), false, JSON.stringify(change));
  }
});
