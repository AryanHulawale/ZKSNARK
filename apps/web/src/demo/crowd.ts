// A demo's phones: a few of the same app as the Phone screen runs, each with a key and a
// memory of its own in this page, gone when it closes.

import { keysFromPair } from "#core/device.ts";
import type { Shape } from "#core/geo.ts";
import { ownMessage, type OwnRequest } from "#core/protocol.ts";
import { PhoneEngine } from "../phone/engine.ts";
import { ownRequest } from "../phone/ownRequest.ts";
import { capital } from "../shared/format.ts";
import { memoryStorage, openStorage } from "../shared/storage.ts";
import { serverNow } from "../shared/time.ts";
import type { Person, Scene } from "./scenes.ts";
import { BEEN_SECONDS, placeOf } from "./story.ts";

export type CrowdPhone = { person: Person; engine: PhoneEngine; deviceId: string };

// The keys of the demo's phones that the server still has. They outlast the page only so
// that the phones can be erased there once they are off: the verifier's list would fill with
// dead phones otherwise.
const keep = openStorage("queryguard-demo");
const PHONES = "phones";

export async function switchOn({ people, verifierId, inner: { the } }: Scene, inner: Shape): Promise<CrowdPhone[]> {
  await eraseOld();
  const phones = people.map((person) => {
    const memory = memoryStorage();
    const [lat, lon] = placeOf(inner, person);
    const before = placeOf(inner, person, "before");
    const engine = new PhoneEngine({
      keep: memory,
      settings: { simulated: { lat, lon }, counted: true },
      been: { seconds: BEEN_SECONDS, from: person.before ? { lat: before[0], lon: before[1] } : undefined },
    });
    return { person, engine, memory, at: { lat, lon } };
  });
  try {
    await Promise.all(phones.map(({ engine }) => engine.start()));
    await keep.write(PHONES, (await Promise.all(phones.map(({ memory }) => memory.read<CryptoKeyPair>("pair")))).filter(Boolean));
    return await Promise.all(
      phones.map(async ({ person, engine, at }) => {
        const { deviceId, problem } = engine.getSnapshot();
        if (!deviceId) throw new Error(problem ?? "A phone didn't start.");
        if (person.hides) await engine.addPrivatePlace(capital(the), at);
        await engine.setConsent(verifierId, true);
        await engine.checkNow(); // by the end of it the phone has the rules, and the server its choices
        const now = engine.getSnapshot();
        if (!now.rules.registry || now.unsent > 0) throw new Error(now.problem ?? now.notice ?? `${person.name}'s phone didn't get through to the server.`);
        return { person, engine, deviceId };
      }),
    );
  } catch (error) {
    await switchOff(phones);
    throw error;
  }
}

export async function switchOff(phones: Pick<CrowdPhone, "engine">[]): Promise<void> {
  await Promise.all(phones.map(({ engine }) => engine.stop()));
  await eraseOld();
}

// Have the server erase the phones that are off. Those it couldn't be asked about wait for
// the next time.
export async function eraseOld(): Promise<void> {
  const left: CryptoKeyPair[] = [];
  for (const pair of (await keep.read<CryptoKeyPair[]>(PHONES)) ?? []) {
    const keys = await keysFromPair(pair);
    const phone = { deviceId: keys.deviceId, signed: (what: OwnRequest, time: number) => keys.sign(ownMessage(what, keys.deviceId, time)) };
    await ownRequest(phone, "erase", serverNow()).catch(() => left.push(pair));
  }
  await keep.write(PHONES, left);
}
