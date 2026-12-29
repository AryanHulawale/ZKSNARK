// A signing key as text, for wherever one is kept outside a browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fromBase64url, toBase64url } from "../packages/core/src/bytes.ts";
import { deviceIdFor, generateDeviceKeyPair, keysFromPair, verifySignature } from "../packages/core/src/device.ts";
import { keysFromText, keyTextOf, newKeyText, pairFromText } from "../packages/core/src/keyText.ts";

test("a key written as text signs as the same key every time", async () => {
  const text = await newKeyText();
  assert.match(text, /^qgk_[A-Za-z0-9_-]{128}$/, "one line, without a character that a settings file or a shell would take for something else");
  const [keys, again] = [await keysFromText(text), await keysFromText(` ${text}\n`)];
  assert.equal(keys.publicKey, again.publicKey);
  assert.equal(keys.deviceId, await deviceIdFor(keys.publicKey));
  assert.equal(await verifySignature(keys.publicKey, "hello", await again.sign("hello")), true);
  assert.equal(await verifySignature(keys.publicKey, "hello!", await again.sign("hello")), false);
  assert.notEqual((await keysFromText(await newKeyText())).publicKey, keys.publicKey);
});

test("text that isn't a whole key is refused, also where the two halves don't belong together", async () => {
  const [text, other] = [await newKeyText(), await newKeyText()];
  const bytes = (t: string) => fromBase64url(t.slice(4));
  const mixed = new Uint8Array([...bytes(text).subarray(0, 32), ...bytes(other).subarray(32)]);
  const flipped = bytes(text);
  flipped[5] ^= 1;
  for (const wrong of ["", "qgk_", text.slice(0, -1), `${text}A`, text.slice(4), text.replace("qgk_", "qgv_"), `qgk_${toBase64url(mixed)}`, `qgk_${toBase64url(flipped)}`, `qgk_${"A".repeat(128)}`]) {
    await assert.rejects(keysFromText(wrong), /isn't a QueryGuard key/, wrong.slice(0, 12));
  }
});

test("a browser's key can be read out only if it was made for that, and never once it was read in", async () => {
  assert.equal(await keyTextOf(await generateDeviceKeyPair()), undefined);
  const pair = await generateDeviceKeyPair(true);
  const text = (await keyTextOf(pair))!;
  assert.equal((await keysFromText(text)).publicKey, (await keysFromPair(pair)).publicKey);
  assert.equal(await keyTextOf(await pairFromText(text)), undefined);
});
