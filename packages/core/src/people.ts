// The people a verifier asks about: what it calls each of them, and whose phone is whose.
// The list stays with the verifier. Phones and the server never hear any of it: to them a
// person is a phone's id, and an invitation is a hash (invite.ts).

import { randomBytes, toBase64url } from "./bytes.ts";
import { csvText, readTable } from "./csv.ts";
import { idOf, takenBy } from "./invite.ts";
import type { PhonesJson } from "./wire.ts";

export type Person = {
  id: string; // of this list only
  name: string;
  number: string; // what else they go by: a roll, employee or customer number
  group: string;
  deviceId?: string; // their phone, once it is known
  code?: string; // the invitation made for them last
};
export type Names = Record<string, string>; // what this verifier calls each phone, by its id

export const MAX_PEOPLE = 5000;
export const LONGEST = { name: 60, number: 40, group: 40 } as const;

const ID = /^[A-Za-z0-9_-]{22}$/; // a phone's id, or an invitation's code
const newId = () => toBase64url(randomBytes(9));

export const personFor = (about: Partial<Person> = {}): Person => ({ id: newId(), name: "", number: "", group: "", ...about });

export const namesOf = (people: readonly Person[]): Names => Object.fromEntries(people.flatMap(({ deviceId, name }) => (deviceId ? [[deviceId, name]] : [])));

export const groupsOf = (people: readonly Person[]): string[] => [...new Set(people.map((p) => p.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });

// "stopped": their phone doesn't let this verifier ask any more, or was erased.
export type Standing = "ready" | "stopped" | "invited" | "none";

export function standingOf({ deviceId, code }: Person, allowed: ReadonlySet<string>): Standing {
  if (deviceId) return allowed.has(deviceId) ? "ready" : "stopped";
  return code ? "invited" : "none";
}

// The list with this name for the owner of a phone, who may not be on it yet.
export function called(people: readonly Person[], deviceId: string, name: string): Person[] {
  if (people.some((p) => p.deviceId === deviceId)) return people.map((p) => (p.deviceId === deviceId ? { ...p, name } : p));
  return [...people, personFor({ name, deviceId })];
}

// ---------------- whose phone is whose ----------------

// The list with the phones that have taken up somebody's invitation. A new phone takes the
// place of an old one only with an invitation the old one didn't have. If two phones have the
// same one, somebody passed it on: whoever was first keeps it, and the person is in `twice`.
export async function attach(people: Person[], devices: Pick<PhonesJson["devices"][number], "deviceId" | "invite" | "since">[]): Promise<{ people: Person[]; twice: Set<string> }> {
  const codes = await codesOf(people);
  const takers = new Map<string, string[]>(); // by code, the phones that took it up, the first one first
  for (const { deviceId, invite } of [...devices].sort((a, b) => a.since - b.since)) {
    const code = invite ? await takenBy(invite, deviceId, codes) : undefined;
    if (code) takers.set(code, [...(takers.get(code) ?? []), deviceId]);
  }
  const twice = new Set<string>();
  const owner = new Map<string, string>(); // by phone, the person whose it now is
  for (const { id, code, deviceId } of people) {
    const phones = (code && takers.get(code)) || [];
    if (phones.length > 1) twice.add(id);
    if (phones.length > 0) owner.set(deviceId && phones.includes(deviceId) ? deviceId : phones[0], id);
  }
  const phoneOf = new Map([...owner].map(([deviceId, id]) => [id, deviceId]));
  let changed = false;
  const next = people.map((p) => {
    const theirs = phoneOf.get(p.id) ?? (p.deviceId && (owner.get(p.deviceId) ?? p.id) === p.id ? p.deviceId : undefined);
    if (theirs === p.deviceId) return p;
    changed = true;
    return { ...p, deviceId: theirs };
  });
  return { people: changed ? next : people, twice };
}

const ids = new Map<string, string>(); // of the codes, each worked out once

async function codesOf(people: readonly Person[]): Promise<Map<string, string>> {
  const codes = new Map<string, string>();
  for (const { code } of people) {
    if (!code) continue;
    const id = ids.get(code) ?? (await idOf(code));
    ids.set(code, id);
    codes.set(id, code);
  }
  return codes;
}

// ---------------- the list as a file ----------------

const COLUMNS = {
  name: ["name", "full name", "person", "student", "student name", "employee", "employee name", "worker", "worker name", "staff name", "driver", "carer", "caregiver", "guard"],
  first: ["first name", "firstname", "given name", "forename"],
  last: ["last name", "lastname", "surname", "family name"],
  number: ["number", "no", "id", "employee no", "employee number", "employee id", "emp id", "staff id", "roll no", "roll number", "student id", "reference", "ref", "code"],
  group: ["group", "team", "class", "department", "division", "batch", "crew", "shift", "section", "site"],
  phone: ["queryguard phone"],
  code: ["invitation"],
};

export type FromFile = { people: Person[]; added: number; matched: number; problems: string[] };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The list with what a file says. A row is about somebody on the list already if it has their
// phone, their invitation, their number, or their name and group. What the file has no column
// for, and whose phone is whose, stays as it is. Two people can have one name, but not one number.
export function listFromFile(text: string, before: readonly Person[]): FromFile {
  const { rows, missing } = readTable(text, COLUMNS);
  if (missing.includes("name") && missing.includes("first")) throw new Error('The file needs a column called "Name" in its first line.');
  if (rows.length === 0) throw new Error("There is nobody in the file under its first line.");

  const people = [...before];
  const left = new Set(before.map((p) => p.id)); // those no row was about yet
  const numbers = new Set<string>(); // those rows were about already
  const problems: string[] = [];
  let [added, matched] = [0, 0];
  for (const row of rows) {
    const name = (row.name || `${row.first} ${row.last}`).replace(/\s+/g, " ").trim().slice(0, LONGEST.name);
    if (!name) {
      problems.push(`Line ${row.line} has no name.`);
      continue;
    }
    let [deviceId, code] = [row.phone, row.code].map((id) => (ID.test(id) ? id : undefined));
    const cut = [row.phone && !deviceId && "the phone's id", row.code && !code && "the invitation"].filter(Boolean);
    if (cut.length > 0) problems.push(`Line ${row.line}: ${cut.join(" and ")} ${cut.length > 1 ? "aren't whole ones, so they are" : "isn't a whole one, so it's"} left out.`);

    const about = { number: row.number.slice(0, LONGEST.number), group: row.group.replace(/\s+/g, " ").slice(0, LONGEST.group) };
    const key = about.number.trim().toLowerCase();
    if (key && numbers.has(key)) {
      problems.push(`Line ${row.line}: number ${about.number} is on an earlier line already, so it's left out.`);
      continue;
    }
    numbers.add(key);

    const free = people.filter((p) => left.has(p.id));
    const known =
      free.find((p) => (deviceId && p.deviceId === deviceId) || (code && p.code === code)) ??
      (about.number ? free.find((p) => same(p.number, about.number)) : undefined) ??
      free.find((p) => same(p.name, name) && (missing.includes("group") || same(p.group, about.group)) && !(p.number && about.number));
    if (people.some((p) => p !== known && ((deviceId && p.deviceId === deviceId) || (code && p.code === code)))) {
      problems.push(`Line ${row.line}: somebody else has that phone or invitation, so it's left out.`);
      deviceId = code = undefined;
    }

    if (known) {
      left.delete(known.id);
      matched += 1;
      const next = { ...known, name, number: about.number || known.number, group: missing.includes("group") ? known.group : about.group };
      if (!known.deviceId && deviceId) next.deviceId = deviceId;
      if (!known.code && code) next.code = code;
      people[people.indexOf(known)] = next;
    } else if (people.length < MAX_PEOPLE) {
      added += 1;
      people.push(personFor({ name, ...about, ...(deviceId && { deviceId }), ...(code && { code }) }));
    } else {
      problems.push(`A list holds ${MAX_PEOPLE} people at most, so the file is read up to line ${row.line - 1}.`);
      break;
    }
  }
  return { people, added, matched, problems };
}

export const listToCsv = (people: readonly Person[]): string =>
  csvText([["Name", "Number", "Group", "QueryGuard phone", "Invitation"], ...people.map((p) => [p.name, p.number, p.group, p.deviceId ?? "", p.code ?? ""])]);

export const linksToCsv = (people: readonly Person[], linkFor: (code: string) => string): string =>
  csvText([["Name", "Number", "Group", "Link"], ...people.map((p) => [p.name, p.number, p.group, linkFor(p.code!)])]);
