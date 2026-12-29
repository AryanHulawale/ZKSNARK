// The admin's recovery file: the key that signs the rules, in a file that only a passphrase
// opens. Without the key nobody can change the rules, and every phone's owner would have to
// accept a new admin. With the file, another browser goes on where this one was.
//
// The key can be read out only until the admin has the file, or has said that they do without.
// Then it is changed for one that signs the same and can't be read out, like every other key.

import { fingerprint, keysFromPair } from "#core/device.ts";
import { keyTextOf, pairFromText } from "#core/keyText.ts";
import { aboutOf, seal, unseal } from "#core/sealed.ts";
import type { Storage } from "../shared/storage.ts";

export const KEY = "pair";
const MADE = "recovery-file"; // the day this browser's admin saved theirs

export async function canBeCopied(storage: Storage): Promise<boolean> {
  return (await storage.read<CryptoKeyPair>(KEY))?.privateKey.extractable ?? false;
}

export const savedRecovery = (storage: Storage) => storage.read<string>(MADE);

export async function recoveryFile(storage: Storage, passphrase: string, about: { server: string; organisation: string; today: string }): Promise<{ name: string; text: string }> {
  const pair = await storage.read<CryptoKeyPair>(KEY);
  const key = pair && (await keyTextOf(pair));
  if (!key) throw new Error("This browser's key can't be copied any more.");
  const { publicKey } = await keysFromPair(pair);
  const { server, organisation, today } = about;
  return {
    name: `queryguard-admin-${today}.json`,
    text: await seal("admin-key", { server, organisation, key: await fingerprint(publicKey), made: today }, key, passphrase),
  };
}

// From now on the key can't be read out. `made`: when the file was saved, if there is one.
export async function closeKey(storage: Storage, made?: string): Promise<void> {
  const pair = await storage.read<CryptoKeyPair>(KEY);
  const key = pair && (await keyTextOf(pair));
  if (key) await storage.writeAll(new Map<string, unknown>([[KEY, await pairFromText(key)], [MADE, made]]));
}

export type RecoveryAbout = { server: string; organisation: string; key: string; made: string };

// What a file says it is, before anybody types its passphrase.
export function readRecoveryFile(text: string): RecoveryAbout {
  const { server = "", organisation = "", key = "", made = "" } = aboutOf("admin-key", text);
  return { server, organisation, key, made };
}

// Makes the file's key this browser's, if it is the one that this server's rules are signed
// with (`current`), or if the server has no admin yet.
export async function takeRecoveryFile(storage: Storage, text: string, passphrase: string, current: string | null): Promise<void> {
  const pair = await pairFromText(await unseal("admin-key", text, passphrase));
  const { publicKey } = await keysFromPair(pair);
  if (current !== null && publicKey !== current) {
    throw new Error(`This file has the key ${await fingerprint(publicKey)}, and this server's admin signs with ${await fingerprint(current)}.`);
  }
  await storage.writeAll(new Map<string, unknown>([[KEY, pair], [MADE, readRecoveryFile(text).made]]));
}
