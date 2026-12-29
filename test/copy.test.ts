// A copy of a verifier's dashboard, taken to another browser: its people and its rounds.

import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFile, readCopy, takeCopy } from "../apps/web/src/verifier/copy.ts";
import { MAX_PEOPLE, personFor, type Person } from "../apps/web/src/verifier/people.ts";
import type { Round } from "../apps/web/src/verifier/sheet.ts";
import { memoryStorage } from "../apps/web/src/shared/storage.ts";
import { PURPOSE, SITE, T0 } from "./helpers.ts";

const [ME, PASSPHRASE] = ["site-a-desk", "correct horse battery"];
const ASHA = personFor({ name: "Asha", number: "7", group: "Night", deviceId: "phone-of-asha", code: "code-of-asha" });
const RAVI = personFor({ name: "Ravi" });

const round = (id: string, tEnd: number, about: Partial<Round> = {}): Round => ({
  id,
  zoneName: SITE.name,
  zone: { lat: SITE.lat, lon: SITE.lon, radiusMetres: SITE.radiusMetres },
  purpose: PURPOSE,
  parts: 1,
  tStart: tEnd - 600,
  tEnd,
  takenAt: tEnd + 90,
  asked: [{ personId: ASHA.id, name: "Asha", deviceId: "phone-of-asha", queryId: "q1", ended: { mark: "present", detail: "", level: "high", score: 100 } }],
  ...about,
});

async function desk(people: Person[], rounds: Round[], verifierId = ME) {
  const storage = memoryStorage();
  await storage.write(`people ${verifierId}`, people);
  for (const r of rounds) await storage.write(`round ${verifierId} ${String(r.tEnd).padStart(11, "0")} ${r.id}`, r);
  const all = async () => ({ people: await storage.read<Person[]>(`people ${verifierId}`), rounds: [...(await storage.readAll<Round>(`round ${verifierId} `)).values()] });
  return { storage, all };
}
const fileOf = (storage: Parameters<typeof copyFile>[0], verifierId = ME) => copyFile(storage, verifierId, PASSPHRASE, { name: "Site A desk", server: "http://localhost:3000", today: "2026-12-29" });

test("another browser gets the people and the rounds, and nothing else can be read in the file", async () => {
  const [past, planned] = [round("r1", T0), round("r2", T0 + 9000, { takenAt: null, asked: [], who: { group: "Night" }, series: "s" })];
  const { storage, all } = await desk([ASHA, RAVI], [past, planned]);
  await storage.write(`people another-desk`, [personFor({ name: "Somebody else's" })]);
  const { name, text } = await fileOf(storage);
  assert.equal(name, "queryguard-site-a-desk-2026-12-29.json");
  assert.ok(!text.includes("Asha") && !text.includes("code-of-asha"));
  assert.deepEqual(readCopy(text), { verifierId: ME, name: "Site A desk", server: "http://localhost:3000", made: "2026-12-29" });

  const other = await desk([], []);
  assert.deepEqual(await takeCopy(other.storage, ME, text, PASSPHRASE), { people: 2, rounds: 2 });
  assert.deepEqual(await other.all(), await all());
  assert.deepEqual(await takeCopy(other.storage, ME, text, PASSPHRASE), { people: 0, rounds: 0 }, "a second time changes nothing");
});

test("what is in a browser already stays as it is", async () => {
  const { storage } = await desk([ASHA, RAVI], [round("r1", T0), round("r2", T0 + 900)]);
  const { text } = await fileOf(storage);
  const [renamed, hers] = [{ ...RAVI, name: "Ravi K." }, personFor({ name: "Asha P.", deviceId: "phone-of-asha" })];
  const byHand = round("r1", T0, { note: "filled in by hand" });
  const here = await desk([renamed, hers], [byHand]);
  assert.deepEqual(await takeCopy(here.storage, ME, text, PASSPHRASE), { people: 0, rounds: 1 }, "her phone has a name here already");
  assert.deepEqual(await here.all(), { people: [renamed, hers], rounds: [byHand, round("r2", T0 + 900)] });
});

test("a list that would get too long is left as it is", async () => {
  const { storage } = await desk([ASHA], []);
  const full = await desk(Array.from({ length: MAX_PEOPLE }, (_, i) => personFor({ name: `Person ${i}` })), []);
  await assert.rejects(takeCopy(full.storage, ME, (await fileOf(storage)).text, PASSPHRASE), /5000 people at most/);
  assert.equal((await full.all()).people!.length, MAX_PEOPLE);
});

test("a copy goes back only to its own account, and only a sound one", async () => {
  const { storage } = await desk([ASHA], [round("r1", T0)]);
  const { text } = await fileOf(storage);
  const other = await desk([], [], "another-desk");
  await assert.rejects(takeCopy(other.storage, "another-desk", text, PASSPHRASE), /copy of site-a-desk/);
  await assert.rejects(takeCopy(other.storage, ME, text, "wrong horse battery"), /passphrase is wrong/);
  assert.deepEqual((await other.all()).people, []);

  const broken = await desk([{ ...ASHA, name: 7 as unknown as string }, RAVI], [{ ...round("r1", T0), asked: "x" as unknown as [] }, round("r2", T0 + 900)]);
  const here = await desk([], []);
  assert.deepEqual(await takeCopy(here.storage, ME, (await fileOf(broken.storage)).text, PASSPHRASE), { people: 1, rounds: 1 }, "what a dashboard couldn't show is left out");
});
