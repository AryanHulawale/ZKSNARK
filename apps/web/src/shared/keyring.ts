// A signing key kept in this browser. Its private half can't be read out. Two calls at
// once, from two tabs or a double click, mustn't make two keys, so they take turns.

import { generateDeviceKeyPair, keysFromPair, type DeviceKeys } from "#core/device.ts";
import type { Storage } from "./storage.ts";

export async function loadKeys(storage: Storage, name: string): Promise<DeviceKeys | null> {
  const pair = await storage.read<CryptoKeyPair>(name);
  return pair ? keysFromPair(pair) : null;
}

// The saved key, or a new one if there is none. It is on disk before anyone hears of it.
export async function loadOrMakeKeys(storage: Storage, name: string): Promise<DeviceKeys> {
  return navigator.locks.request(`queryguard-key-${name}`, async () => {
    const saved = await loadKeys(storage, name);
    if (saved) return saved;
    const pair = await generateDeviceKeyPair();
    await storage.write(name, pair);
    return keysFromPair(pair);
  });
}
