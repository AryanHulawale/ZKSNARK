// A demo's phones: a few of the same app as the Phone screen runs, each with a key and a
// memory of its own in this page, gone when it closes.

import type { Shape } from "#core/geo.ts";
import { PhoneEngine } from "../phone/engine.ts";
import { capital } from "../shared/format.ts";
import type { Call } from "../shared/http.ts";
import { memoryStorage } from "../shared/storage.ts";
import type { Person, Scene } from "./scenes.ts";
import { BEEN_SECONDS, placeOf } from "./story.ts";

export type CrowdPhone = { person: Person; engine: PhoneEngine; deviceId: string };

export async function switchOn({ people, verifierId, inner: { the } }: Scene, inner: Shape, call: Call): Promise<CrowdPhone[]> {
  const phones = people.map((person) => {
    const [lat, lon] = placeOf(inner, person);
    const before = placeOf(inner, person, "before");
    const engine = new PhoneEngine({
      call,
      keep: memoryStorage(),
      settings: { simulated: { lat, lon }, counted: true },
      been: { seconds: BEEN_SECONDS, from: person.before ? { lat: before[0], lon: before[1] } : undefined },
    });
    return { person, engine, at: { lat, lon } };
  });
  try {
    await Promise.all(phones.map(({ engine }) => engine.start()));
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
}
