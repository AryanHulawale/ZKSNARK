// A signing key kept in this browser. Its private half can't be read out, unless it was made
// to be copied (the admin's, for its recovery file). Two calls at once, from two tabs or a
// double click, mustn't make two keys, so they take turns.

import { generateDeviceKeyPair, keysFromPair, type DeviceKeys } from "#core/device.ts";
import type { Storage } from "./storage.ts";

export async function loadKeys(storage: Storage, name: string): Promise<DeviceKeys | null> {
  const pair = await storage.read<CryptoKeyPair>(name);
  if (!pair) return null;
  void storage.keep().catch(() => {}); // Firefox asks its user, who may take a while
  return keysFromPair(pair);
}

// The saved key, or a new one if there is none. It is on disk before anyone hears of it.
export async function loadOrMakeKeys(storage: Storage, name: string, { copyable = false } = {}): Promise<DeviceKeys> {
  return navigator.locks.request(`queryguard-key-${name}`, async () => {
    const saved = await loadKeys(storage, name);
    if (saved) return saved;
    await storage.write(name, await generateDeviceKeyPair(copyable));
    return (await loadKeys(storage, name))!;
  });
}
