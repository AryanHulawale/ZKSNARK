// What the admin console and a verifier's dashboard do, for tests: an authorizer that
// publishes signed registries, and verifiers with accounts, keys and approval.

import assert from "node:assert/strict";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { bareShape, type Shape } from "../packages/core/src/geo.ts";
import { signQuestion, type Query, type Question } from "../packages/core/src/protocol.ts";
import { DEFAULT_POLICY, signRegistry, type Policy, type RegisteredZone, type Registry, type SignedRegistry } from "../packages/core/src/registry.ts";
import type { Server } from "../packages/core/src/server.ts";

export const T0 = 1_766_300_000;
export const DAY = 24 * 3600;

// A 100 m zone on the 0.001° grid, and the size of a metre there.
export const SITE: RegisteredZone = { zoneId: "site-a", name: "Site A", lat: 18.922, lon: 72.835, radiusMetres: 100 };
export const NORTH = 1 / 110_700; // degrees of latitude per metre
export const EAST = 1 / 105_300; // degrees of longitude per metre

export const PURPOSE = "Attendance"; // what every verifier here is approved for, and asks for

export type Asker = { verifierId: string; organisation: string; token: string; keys: DeviceKeys };

export async function openOffice(server: Server, options: { zones?: RegisteredZone[]; policy?: Partial<Policy> } = {}) {
  const authorizer = await createDeviceKeys();
  assert.deepEqual(await server.claim(await server.newSetupCode(), authorizer.publicKey), { ok: true });
  let current: SignedRegistry = {
    version: 0,
    issuedAt: 0,
    policy: { ...DEFAULT_POLICY, ...options.policy },
    zones: options.zones ?? [SITE],
    verifiers: [],
    logKey: await server.logKey(),
    signature: "",
  };
  // The next edition, with this changed, signed but not published.
  const edition = (change: Partial<Registry> = {}): Promise<SignedRegistry> =>
    signRegistry(authorizer, { ...current, version: current.version + 1, issuedAt: server.now(), ...change });
  const publish = async (change: Partial<Registry> = {}) => {
    const next = await edition(change);
    assert.deepEqual(await server.publish(next), { ok: true });
    current = next;
  };
  // An account whose dashboard made a key, approved by the authorizer for a year.
  const hire = async (verifierId: string, organisation = verifierId, name = verifierId): Promise<Asker> => {
    const keys = await createDeviceKeys();
    const token = await server.createVerifier(verifierId, name, organisation);
    assert.deepEqual(await server.submitKey(verifierId, keys.publicKey), { ok: true });
    const credential = { verifierId, name, organisation, purposes: [PURPOSE], publicKey: keys.publicKey, expiresAt: server.now() + 365 * DAY };
    await publish({ verifiers: [...current.verifiers, credential] });
    return { verifierId, organisation, token, keys };
  };
  return { authorizer, edition, publish, hire, registry: () => current };
}

// A question signed the way the dashboard signs it, asked at `now`.
let nonce = 1_000n;
export function questionFrom(
  asker: Pick<Asker, "verifierId" | "keys">,
  deviceId: string,
  now: number,
  about: { zone?: Shape } & Partial<Omit<Question, "zone">> = {},
): Promise<Query> {
  const { zone = SITE, ...change } = about;
  nonce += 1n;
  return signQuestion(asker.keys, {
    verifierId: asker.verifierId,
    deviceId,
    zone: bareShape(zone),
    side: "inside",
    parts: 1,
    purpose: PURPOSE,
    tStart: T0 + 60,
    tEnd: T0 + 240,
    nonce,
    issuedAt: now,
    expiresAt: now + 600,
    ...change,
  });
}
