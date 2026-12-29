// The desk of whoever asks in a demo: its list of the people, and the rounds it takes. Its
// dashboard has the same ones, from this browser's storage.

import { loadPeople, savePeople, type Person } from "../verifier/people.ts";
import { roundsFor } from "../verifier/desk.ts";
import type { Rounds } from "../verifier/rounds.ts";
import type { CrowdPhone } from "./crowd.ts";
import type { DemoOffice } from "./office.ts";

export function openDesk({ scene: { verifierId }, token, keys, registry }: DemoOffice, phones: readonly CrowdPhone[]): { people: Person[]; rounds: Rounds } {
  // The same people every time, each with the phone they have in this demo.
  const people = phones.map(({ person: { name, group }, deviceId }, i) => ({ id: `demo-${name}`, name, number: `${101 + i}`, group, deviceId }));
  const names = new Set(people.map((p) => p.name));
  void loadPeople(verifierId).then((before) => savePeople(verifierId, [...people, ...before.filter((p) => !names.has(p.name))]));
  const office = { token, keys, registry, people, allowed: phones, may: true, onSignOut: () => {} };
  return { people, rounds: roundsFor(verifierId, () => office) };
}
