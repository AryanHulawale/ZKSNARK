import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeviceKeys, deviceIdFor, fingerprint, verifySignature } from "../packages/core/src/device.ts";

test("a device's signature verifies with its public key", async () => {
  const keys = await createDeviceKeys();
  const signature = await keys.sign("root 123");
  assert.equal(await verifySignature(keys.publicKey, "root 123", signature), true);
});

test("a signature fails for a changed message", async () => {
  const keys = await createDeviceKeys();
  const signature = await keys.sign("root 123");
  assert.equal(await verifySignature(keys.publicKey, "root 124", signature), false);
});

test("a signature fails under another device's key", async () => {
  const mine = await createDeviceKeys();
  const theirs = await createDeviceKeys();
  assert.equal(await verifySignature(theirs.publicKey, "root 123", await mine.sign("root 123")), false);
});

test("a malformed key or signature is refused instead of throwing", async () => {
  const keys = await createDeviceKeys();
  const signature = await keys.sign("m");
  assert.equal(await verifySignature("not-a-key", "m", signature), false);
  assert.equal(await verifySignature(keys.publicKey, "m", "%%%"), false);
  assert.equal(await verifySignature(keys.publicKey, "m", ""), false);
});

test("the device id comes from the public key: stable, short and different per device", async () => {
  const a = await createDeviceKeys();
  const b = await createDeviceKeys();
  assert.equal(a.deviceId, await deviceIdFor(a.publicKey));
  assert.notEqual(a.deviceId, b.deviceId);
  assert.match(a.deviceId, /^[A-Za-z0-9_-]{22}$/); // 128 bits, base64url
});

test("a key's fingerprint is short enough to read out, stable, and different per key", async () => {
  const [a, b] = [await createDeviceKeys(), await createDeviceKeys()];
  assert.match(await fingerprint(a.publicKey), /^([0-9A-F]{4} ){4}[0-9A-F]{4}$/);
  assert.equal(await fingerprint(a.publicKey), await fingerprint(a.publicKey));
  assert.notEqual(await fingerprint(a.publicKey), await fingerprint(b.publicKey));
});
