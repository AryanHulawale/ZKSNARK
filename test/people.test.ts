// The people a verifier asks about: whose phone is whose, and the list as a file.

import { test } from "node:test";
import assert from "node:assert/strict";
import { newCode, takeUp } from "../packages/core/src/invite.ts";
import { attach, called, groupsOf, linksToCsv, listFromFile, listToCsv, namesOf, standingOf, type Person } from "../packages/core/src/people.ts";

const PHONE = { A: "A".repeat(22), B: "B".repeat(22), C: "C".repeat(22) };
const person = (name: string, more: Partial<Person> = {}): Person => ({ id: `id of ${name}`, name, number: "", group: "", ...more });
const device = (deviceId: string, invite: string | null = null, since = 0) => ({ deviceId, invite, since });
const phonesOf = (people: Person[]) => Object.fromEntries(people.map((p) => [p.name, p.deviceId]));

test("the phone that takes up an invitation is the invited person's", async () => {
  const [asha, bilal] = [person("Asha", { code: newCode() }), person("Bilal", { code: newCode() })];
  const { people, twice } = await attach([asha, bilal], [device(PHONE.A, await takeUp(bilal.code!, PHONE.A)), device(PHONE.B), device(PHONE.C, await takeUp(newCode(), PHONE.C))]);
  assert.deepEqual(phonesOf(people), { Asha: undefined, Bilal: PHONE.A }, "a phone without an invitation of ours is nobody's");
  assert.equal(twice.size, 0);
  const again = await attach(people, [device(PHONE.A, await takeUp(bilal.code!, PHONE.A))]);
  assert.equal(again.people, people, "nothing new, so nothing to save");
});

test("a server that passes one phone's invitation off as another's gets nowhere", async () => {
  const asha = person("Asha", { code: newCode() });
  const { people } = await attach([asha], [device(PHONE.B, await takeUp(asha.code!, PHONE.A))]);
  assert.deepEqual(phonesOf(people), { Asha: undefined });
});

test("a new phone takes the old one's place only with a new invitation", async () => {
  const old = newCode();
  const [asha] = (await attach([person("Asha", { code: old })], [device(PHONE.A, await takeUp(old, PHONE.A), 10)])).people;

  // Somebody else opened the same link: the first phone stays, and the list says so.
  const devices = [device(PHONE.B, await takeUp(old, PHONE.B), 20), device(PHONE.A, await takeUp(old, PHONE.A), 10)];
  const shared = await attach([asha], devices);
  assert.deepEqual(phonesOf(shared.people), { Asha: PHONE.A });
  assert.deepEqual([...shared.twice], [asha.id]);
  const unseen = await attach([person("Asha", { code: old })], devices);
  assert.deepEqual(phonesOf(unseen.people), { Asha: PHONE.A }, "the one that was first");

  const invitedAgain = { ...asha, code: newCode() };
  const waiting = await attach([invitedAgain], [device(PHONE.A, await takeUp(old, PHONE.A), 10)]);
  assert.deepEqual(phonesOf(waiting.people), { Asha: PHONE.A }, "until the new one is there");
  const changed = await attach([invitedAgain], [device(PHONE.A, await takeUp(old, PHONE.A), 10), device(PHONE.C, await takeUp(invitedAgain.code, PHONE.C), 30)]);
  assert.deepEqual(phonesOf(changed.people), { Asha: PHONE.C });
  assert.equal(changed.twice.size, 0);
});

test("one phone can't stand for two people", async () => {
  const [asha, bilal] = [person("Asha", { deviceId: PHONE.A }), person("Bilal", { code: newCode() })];
  const { people } = await attach([asha, bilal], [device(PHONE.A, await takeUp(bilal.code!, PHONE.A))]);
  assert.deepEqual(phonesOf(people), { Asha: undefined, Bilal: PHONE.A });
});

test("how someone stands is said by their phone's permission", () => {
  const allowed = new Set([PHONE.A]);
  assert.equal(standingOf(person("Asha", { deviceId: PHONE.A }), allowed), "ready");
  assert.equal(standingOf(person("Asha", { deviceId: PHONE.B, code: newCode() }), allowed), "stopped");
  assert.equal(standingOf(person("Asha", { code: newCode() }), allowed), "invited");
  assert.equal(standingOf(person("Asha"), allowed), "none");
});

test("naming a phone by hand names its person, or makes one", () => {
  const list = [person("Asha", { deviceId: PHONE.A, group: "Day" }), person("Bilal")];
  const named = called(called(list, PHONE.A, "Asha Rao"), PHONE.B, "Chitra");
  assert.deepEqual(namesOf(named), { [PHONE.A]: "Asha Rao", [PHONE.B]: "Chitra" });
  assert.equal(named.length, 3);
  assert.equal(named[0].group, "Day");
});

test("a list from another program is read, whatever its columns are called", () => {
  const { people, added, matched, problems } = listFromFile("Employee No.;First name;Surname;Team;Phone\n007;Asha;Rao;Night shift;98200 12345\n;Bilal;;;\n;;;Night shift;\n", []);
  assert.deepEqual(people.map(({ name, number, group, deviceId, code }) => [name, number, group, deviceId, code]), [
    ["Asha Rao", "007", "Night shift", undefined, undefined],
    ["Bilal", "", "", undefined, undefined],
  ], "a telephone number isn't a QueryGuard phone");
  assert.deepEqual([added, matched], [2, 0]);
  assert.deepEqual(problems, ["Line 4 has no name."]);
  assert.equal(new Set(people.map((p) => p.id)).size, 2);
  assert.deepEqual(groupsOf([...people, person("Dev", { group: "day shift" })]), ["day shift", "Night shift"]);

  assert.throws(() => listFromFile("a,b\n1,2\n", []), /column.*name/i);
  assert.throws(() => listFromFile("name\n", []), /nobody/i);
});

test("reading a list again changes the people on it, and doubles nobody", () => {
  const first = listFromFile("Name,Group\nAsha,Day\nAsha,Day\nBilal,Day\n", []);
  assert.equal(first.added, 3, "two people can have one name");
  const known = first.people.map((p, i) => (i === 2 ? { ...p, number: "12", deviceId: PHONE.A } : p));
  const next = listFromFile("Name,Group,Number\nasha,Day,\nAsha,Day,\nBilal Khan,Night,12\nChitra,Day,\n", known);
  assert.deepEqual([next.added, next.matched], [1, 3]);
  assert.deepEqual(next.people.map((p) => [p.name, p.group, p.deviceId]), [
    ["asha", "Day", undefined],
    ["Asha", "Day", undefined],
    ["Bilal Khan", "Night", PHONE.A],
    ["Chitra", "Day", undefined],
  ], "by their number first, then by name and group");
  assert.deepEqual(next.people.slice(0, 3).map((p) => p.id), known.map((p) => p.id));
  const bare = listFromFile("Name\nBilal Khan\n", next.people);
  assert.equal(bare.people[2].group, "Night", "a column that isn't in the file changes nothing");
});

test("a number that is in the file twice is one person", () => {
  const { people, added, problems } = listFromFile("Name,Number,Group\nAsha,n-1,Day\nBilal,2,Day\nAsha R.,N-1,Night\n", []);
  assert.deepEqual(people.map((p) => [p.name, p.number, p.group]), [["Asha", "n-1", "Day"], ["Bilal", "2", "Day"]]);
  assert.equal(added, 2);
  assert.deepEqual(problems, ["Line 4: number N-1 is on an earlier line already, so it's left out."]);
  const again = listFromFile("Name,Number\nAsha,n-1\nAsha,n-1\n", people);
  assert.deepEqual([again.people.length, again.matched, again.problems.length], [2, 1, 1], "nor of somebody on the list");
});

test("a saved list opens as it was, on another computer too", () => {
  const list = [person("=Asha", { number: "7", group: "Day", deviceId: PHONE.A, code: newCode() }), person("Bilal, the second", { code: newCode() }), person("Chitra")];
  const opened = listFromFile(listToCsv(list), []);
  assert.deepEqual(opened.problems, []);
  assert.deepEqual(opened.people.map(({ id: _, ...p }) => p), list.map(({ id: _, ...p }) => p));

  const broken = listFromFile(`Name,QueryGuard phone,Invitation\nDev,12,34\nEsha,${PHONE.A},${list[0].code}\nFarhan,${PHONE.A},${list[0].code}\n`, list);
  assert.equal(broken.people.length, 5, "Esha is whoever has that phone");
  assert.deepEqual(broken.problems, ["Line 2: the phone's id and the invitation aren't whole ones, so they are left out.", "Line 4: somebody else has that phone or invitation, so it's left out."]);
});

test("the links to hand out are for those without a phone", () => {
  const list = [person("Asha", { deviceId: PHONE.A, code: newCode() }), person("Bilal", { number: "8", code: newCode() }), person("Chitra")];
  const lines = linksToCsv(list.filter((p) => !p.deviceId && p.code), (code) => `https://x.example/phone#invite=site-a.${code}`).trim().split("\r\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[1], `Bilal,8,,https://x.example/phone#invite=site-a.${list[1].code}`);
});
