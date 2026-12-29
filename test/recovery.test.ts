// The admin's recovery file: the key that signs the rules, taken to another browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fingerprint } from "../packages/core/src/device.ts";
import { canBeCopied, closeKey, readRecoveryFile, recoveryFile, savedRecovery, takeRecoveryFile } from "../apps/web/src/admin/recovery.ts";
import { loadKeys, loadOrMakeKeys } from "../apps/web/src/shared/keyring.ts";
import { memoryStorage, type Storage } from "../apps/web/src/shared/storage.ts";

const PASSPHRASE = "correct horse battery";
const NAME = "pair";

async function admin() {
  const storage = memoryStorage();
  const keys = await loadOrMakeKeys(storage, NAME, { copyable: true });
  return { storage, keys };
}
const fileOf = (storage: Storage, passphrase = PASSPHRASE) => recoveryFile(storage, passphrase, { server: "http://localhost:3000", organisation: "Site A", today: "2026-12-29" });

test("a key is made once, asks to be kept, and can be copied only until that is over", async () => {
  let asked = 0;
  const storage = { ...memoryStorage(), keep: async () => void (asked += 1) };
  const [one, two] = await Promise.all([loadOrMakeKeys(storage, NAME, { copyable: true }), loadOrMakeKeys(storage, NAME, { copyable: true })]);
  assert.equal(one.publicKey, two.publicKey);
  assert.equal(asked, 2, "the browser is asked not to clear it");
  assert.equal(await canBeCopied(storage), true);
  await closeKey(storage);
  assert.equal(await canBeCopied(storage), false);
  await assert.rejects(fileOf(storage), /can't be copied any more/);
  const same = (await loadKeys(storage, NAME))!;
  assert.equal(same.publicKey, one.publicKey);
  assert.equal((await same.sign("x")).length, 86, "it still signs");

  const other = memoryStorage();
  await loadOrMakeKeys(other, NAME);
  assert.equal(await canBeCopied(other), false, "no other key can be copied at all");
  assert.equal(await canBeCopied(memoryStorage()), false);
});

test("another browser goes on with the key from the file", async () => {
  const { storage, keys } = await admin();
  assert.equal(await savedRecovery(storage), undefined);
  const { name, text } = await fileOf(storage);
  assert.equal(name, "queryguard-admin-2026-12-29.json");
  assert.equal(await canBeCopied(storage), true, "until they say that they have the file");
  await closeKey(storage, "2026-12-29");
  assert.equal(await savedRecovery(storage), "2026-12-29");

  assert.deepEqual(readRecoveryFile(text), { server: "http://localhost:3000", organisation: "Site A", key: await fingerprint(keys.publicKey), made: "2026-12-29" });
  const elsewhere = memoryStorage();
  await assert.rejects(takeRecoveryFile(elsewhere, text, "wrong horse battery", keys.publicKey), /passphrase is wrong/);
  assert.equal(await loadKeys(elsewhere, NAME), null);
  await takeRecoveryFile(elsewhere, text, PASSPHRASE, keys.publicKey);
  assert.equal((await loadKeys(elsewhere, NAME))!.publicKey, keys.publicKey);
  assert.equal(await canBeCopied(elsewhere), false);
  assert.equal(await savedRecovery(elsewhere), "2026-12-29", "that file is still the one");

  // A server that lost everything has no admin yet: the key is ready to become it again.
  const fresh = memoryStorage();
  await takeRecoveryFile(fresh, text, PASSPHRASE, null);
  assert.equal((await loadOrMakeKeys(fresh, NAME, { copyable: true })).publicKey, keys.publicKey);
});

test("the file of another admin is told by its key, and changes nothing here", async () => {
  const [ours, theirs] = [await admin(), await admin()];
  const { text } = await fileOf(theirs.storage);
  const here = memoryStorage();
  const before = await loadOrMakeKeys(here, NAME);
  const [file, server] = [await fingerprint(theirs.keys.publicKey), await fingerprint(ours.keys.publicKey)];
  await assert.rejects(takeRecoveryFile(here, text, PASSPHRASE, ours.keys.publicKey), (error: Error) => error.message.includes(file) && error.message.includes(server));
  assert.equal((await loadKeys(here, NAME))!.publicKey, before.publicKey);
});
