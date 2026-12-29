// The people this verifier asks about (people.ts in the core), kept in this browser.

import { personFor, type Names, type Person } from "#core/people.ts";
import { storage } from "./signer.ts";

export * from "#core/people.ts";

export const keyOf = (verifierId: string) => `people ${verifierId}`;

// Several tabs may change the list, so they take turns.
export const inTurn = <T>(verifierId: string, work: () => Promise<T>) => navigator.locks.request(`queryguard-people-${verifierId}`, work) as Promise<T>;

export async function loadPeople(verifierId: string): Promise<Person[]> {
  const kept = await storage.read<Person[]>(keyOf(verifierId));
  if (kept) return kept;
  const names = (await storage.read<Names>(`names ${verifierId}`)) ?? {}; // what there was before there were people
  return Object.entries(names).flatMap(([deviceId, name]) => (name.trim() ? [personFor({ name, deviceId })] : []));
}

export const savePeople = (verifierId: string, people: Person[]) => storage.write(keyOf(verifierId), people);
