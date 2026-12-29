// Attendance rounds: asked at once or planned ahead, kept in the verifier's browser, and
// finished after a reload. The server here only remembers what it was asked.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { RegisteredZone } from "../packages/core/src/registry.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { memoryStorage } from "../apps/web/src/shared/storage.ts";
import type { Check } from "../apps/web/src/verifier/check.ts";
import type { Person } from "../apps/web/src/verifier/people.ts";
import { ASK_AFTER, Rounds, type Asker } from "../apps/web/src/verifier/rounds.ts";
import { sheetOf, type Round } from "../apps/web/src/verifier/sheet.ts";
import { DAY, T0 } from "./helpers.ts";

const HALL: RegisteredZone = { zoneId: "hall", name: "Hall", lat: 18.922, lon: 72.835, radiusMetres: 100 };
const PEOPLE: Person[] = [
  { id: "p1", name: "Asha", number: "1", group: "Day", deviceId: "phone-asha" },
  { id: "p2", name: "Bilal", number: "2", group: "Night", deviceId: "phone-bilal" },
  { id: "p3", name: "Chitra", number: "", group: "Day" },
];
const NOBODY = new Map<string, ResultJson>();

function desk() {
  const storage = memoryStorage();
  const state = {
    now: T0,
    people: PEOPLE,
    allowed: ["phone-asha", "phone-bilal", "phone-stranger"],
    zones: [HALL],
    remember: DAY,
    away: false,
    refuse: {} as Record<string, string>,
    asked: [] as { deviceId: string; radius: number; tEnd: number }[],
    answers: new Map<string, ResultJson>(),
    check: { state: "valid" } as Check,
    lookedUp: 0,
    ready: true,
    told: 0,
  };
  const lines = new Map<string, Promise<unknown>>(); // by the lock's name, as a browser's are
  const lock = <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const next = (lines.get(name) ?? Promise.resolve()).then(work, work);
    lines.set(name, next.catch(() => {}));
    return next;
  };
  const asker: Asker = {
    now: () => state.now,
    ready: () => state.ready,
    team: () => ({ people: state.people, allowed: new Set(state.allowed) }),
    zones: () => state.zones,
    remember: () => state.remember,
    ask: async ({ deviceId, zone, tEnd }) => {
      if (state.away) throw new Error("Can't reach the QueryGuard server.");
      if (state.refuse[deviceId]) return { problem: state.refuse[deviceId] };
      state.asked.push({ deviceId, radius: zone.radiusMetres, tEnd });
      return { queryId: `q${state.asked.length}` };
    },
    answersAbout: async () => {
      state.lookedUp += 1;
      return [...state.answers.values()];
    },
    check: async () => state.check,
  };
  const open = () => new Rounds("site-a", { storage, lock, asker, tell: () => (state.told += 1) });
  const answer = (queryId: string, given: Partial<ResultJson>) => state.answers.set(queryId, { queryId, state: "proved", answeredZone: HALL, proofs: [{}], assurance: { level: "high", score: 100 }, ...given } as ResultJson);
  return { state, storage, open, answer, given: () => [...state.answers.values()] };
}

const about = (given: Partial<Round> = {}): Round => ({
  id: "r1", zoneId: "hall", zoneName: "Hall", zone: { lat: HALL.lat, lon: HALL.lon, radiusMetres: 100 }, purpose: "Attendance", parts: 1,
  tStart: T0 - 900, tEnd: T0, takenAt: null, asked: [], ...given,
});
const all = (rounds: Rounds) => rounds.between(0, T0 + 1000 * DAY);
const marks = (round: Round) => sheetOf(round, NOBODY, {}).map((r) => [r.name, r.mark]);

test("a round asks each phone once, and keeps those it couldn't ask", async () => {
  const { state, open } = desk();
  state.refuse["phone-bilal"] = "over-budget";
  const rounds = open();
  await rounds.take(about());
  const [round] = await all(rounds);
  assert.deepEqual(state.asked.map((a) => a.deviceId), ["phone-asha", "phone-stranger"]);
  assert.deepEqual(round.asked.map((a) => [a.name, a.queryId, a.problem]), [
    ["Asha", "q1", undefined],
    ["Bilal", undefined, "over-budget"],
    ["Chitra", undefined, "no-phone"],
    [undefined, "q2", undefined],
  ], "a phone nobody has put a name to is asked with everybody");
  assert.equal(round.takenAt, T0);
  assert.deepEqual(marks(round), [["Asha", "waiting"], ["Bilal", "not-asked"], ["Chitra", "not-asked"], ["", "waiting"]]);

  await rounds.take(about({ id: "r2", who: { group: "Day" } }));
  await rounds.take(about({ id: "r3", who: { personId: "p2" } }));
  const byId = Object.fromEntries((await all(rounds)).map((r) => [r.id, r.asked.map((a) => a.name)]));
  assert.deepEqual([byId.r2, byId.r3], [["Asha", "Chitra"], ["Bilal"]]);
});

test("a round that a reload broke off goes on where it was", async () => {
  const { state, open } = desk();
  const first = open();
  const asking = first.take(about());
  state.people = [];
  await asking;
  state.now += 60;
  state.away = true;
  await assert.rejects(first.take(about({ id: "r2" })), /Can't reach/);
  assert.equal(state.asked.length, 3);

  const second = open();
  state.away = false;
  await second.tick();
  assert.equal(state.asked.length, 6, "each phone of the second round once, and none of the first again");
  await second.tick();
  assert.equal(state.asked.length, 6);
  const [r1, r2] = await all(second);
  assert.ok([...r1.asked, ...r2.asked].every((a) => a.queryId || a.problem));
});

test("a planned round is asked by itself once its time is over", async () => {
  const { state, open } = desk();
  const rounds = open();
  await rounds.plan([about({ tStart: T0 + 3600, tEnd: T0 + 7200, who: { group: "Day" } })]);
  state.now = T0 + 7200 + ASK_AFTER - 1;
  await rounds.tick();
  assert.equal(state.asked.length, 0, "the phones' last readings may still be on their way");
  state.now += 1;
  state.people = PEOPLE.map((p) => (p.id === "p3" ? { ...p, deviceId: "phone-chitra" } : p));
  state.allowed.push("phone-chitra");
  state.zones = [{ ...HALL, radiusMetres: 120 }];
  await Promise.all([rounds.tick(), open().tick()]);
  assert.deepEqual(state.asked, [
    { deviceId: "phone-asha", radius: 120, tEnd: T0 + 7200 },
    { deviceId: "phone-chitra", radius: 120, tEnd: T0 + 7200 },
  ], "whoever is in the group now, about the zone as it is now, and once however many tabs are open");
  assert.deepEqual((await all(rounds)).map((r) => [r.takenAt, r.zone.radiusMetres]), [[state.now, 120]]);
});

test("nothing is asked by itself while the verifier may not ask", async () => {
  const { state, open } = desk();
  const rounds = open();
  await rounds.plan([about()]);
  state.now += ASK_AFTER;
  state.ready = false;
  await rounds.tick();
  assert.equal((await all(rounds))[0].takenAt, null, "it waits: it isn't marked as refused");
  state.ready = true;
  await rounds.tick();
  assert.equal(state.asked.length, 3);
});

test("a server that goes away in the middle leaves nobody asked twice, and nobody out", async () => {
  const { state, open } = desk();
  state.people = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, number: "", group: "", deviceId: `phone-${i}` }));
  state.allowed = state.people.map((p) => p.deviceId!);
  const rounds = open();
  const push = state.asked.push.bind(state.asked);
  state.asked.push = (...a) => {
    if (state.asked.length === 24) state.away = true;
    return push(...a);
  };
  await assert.rejects(rounds.take(about()), /Can't reach/);
  const [half] = await all(rounds);
  assert.equal(half.asked.filter((a) => a.queryId).length, state.asked.length, "all that went out are on record");
  assert.equal(rounds.standing(half), "asking");
  state.away = false;
  await rounds.tick();
  assert.deepEqual(state.asked.map((a) => a.deviceId).sort(), [...state.allowed].sort());
  const ids = (await all(rounds))[0].asked.map((a) => a.queryId);
  assert.equal(new Set(ids).size, 40);
});

test("a planned round is left alone once the phones have forgotten, or the zone is gone", async () => {
  const { state, open } = desk();
  const rounds = open();
  await rounds.plan([about({ id: "old", tStart: T0 + 60, tEnd: T0 + 600 }), about({ id: "gone", zoneId: "annexe", tStart: T0 + DAY, tEnd: T0 + DAY + 600 })]);
  state.now = T0 + DAY + 700;
  await rounds.tick();
  assert.equal(state.asked.length, 0);
  const [old, gone] = await all(rounds);
  assert.equal(old.takenAt, null);
  assert.equal(rounds.standing(old), "missed");
  assert.deepEqual(gone.asked.map((a) => a.problem), ["unknown-zone", "unknown-zone", "no-phone", "unknown-zone"]);
  assert.equal(rounds.standing(gone), "done");
});

test("a round that nobody asked in time can still be filled in by hand", async () => {
  const { state, open } = desk();
  const rounds = open();
  await rounds.plan([about({ who: { group: "Day" } })]);
  state.now = T0 + DAY + 1;
  const [missed] = await all(rounds);
  assert.equal(rounds.standing(missed), "missed");
  await rounds.fillIn(missed);
  const [round] = await all(rounds);
  assert.equal(state.asked.length, 0);
  assert.deepEqual(round.asked.map((a) => [a.name, a.problem]), [["Asha", "too-late"], ["Chitra", "no-phone"]]);
  assert.equal(rounds.standing(round), "done");
  assert.deepEqual(rounds.canAskAgain(round), []);
});

test("answers are kept with their round, once they are final and checked", async () => {
  const { state, open, answer, given } = desk();
  const rounds = open();
  await rounds.take(about());
  const [q1] = ["q1", "q2", "q3"];
  answer(q1, {});
  answer("q2", { state: "waiting", proofs: null, assurance: null, answeredZone: null });
  answer("q3", { state: "no-proof", proofs: null, assurance: null, answeredZone: null });
  state.check = { state: "invalid", reason: "Not checked: the rules didn't load.", again: true };
  await rounds.hear(given());
  assert.deepEqual(marks((await all(rounds))[0]).map(([, mark]) => mark), ["waiting", "waiting", "not-asked", "no-proof"], "a proof that couldn't be checked is looked at again");

  state.check = { state: "valid" };
  await rounds.hear(given());
  let [round] = await all(rounds);
  assert.deepEqual(round.asked[0].ended, { mark: "present", detail: "", level: "high", score: 100 });
  assert.equal(rounds.standing(round), "open");

  // The list on the dashboard has moved on: what is missing is asked for.
  answer("q2", { state: "denied", assurance: { score: 0, level: "low", findings: ["jump"], gate: "deny", taintedBy: null, stepUp: null, site: null } });
  assert.equal(state.lookedUp, 0);
  await rounds.hear([]);
  [round] = await all(rounds);
  assert.equal(state.lookedUp, 1);
  assert.equal(round.asked[1].ended?.mark, "denied");
  assert.match(round.asked[1].ended!.detail, /rated Low/);
  assert.equal(rounds.standing(round), "done");
  await rounds.hear([]);
  assert.equal(state.lookedUp, 1);
});

test("an answer the server has deleted doesn't keep a round open", async () => {
  const { state, open } = desk();
  const rounds = open();
  await rounds.take(about({ who: { personId: "p1" } }));
  await rounds.hear([]);
  assert.equal(rounds.standing((await all(rounds))[0]), "open");
  state.now += 700;
  await rounds.tick();
  await rounds.hear([]);
  const [round] = await all(rounds);
  assert.equal(round.asked[0].ended?.mark, "gone");
});

test("a mark set by hand stands beside what the phone showed, and can be taken back", async () => {
  const { open, answer, given } = desk();
  const rounds = open();
  await rounds.take(about());
  answer("q1", { state: "no-proof", proofs: null, assurance: null, answeredZone: null });
  await rounds.hear(given());
  const byHand = { mark: "present", why: "Her phone was flat. I saw her.", at: T0 + 5 } as const;
  await rounds.setByHand((await all(rounds))[0], 0, byHand);
  let [round] = await all(rounds);
  assert.deepEqual(sheetOf(round, NOBODY, {})[0].byHand, byHand);
  assert.equal(round.asked[0].ended?.mark, "no-proof");
  await rounds.setByHand(round, 0, undefined);
  [round] = await all(rounds);
  assert.equal(round.asked[0].byHand, undefined);
});

test("whoever sent no proof can be asked again, while their phone remembers", async () => {
  const { state, open, answer, given } = desk();
  const rounds = open();
  await rounds.take(about());
  answer("q1", { state: "no-proof", proofs: null, assurance: null, answeredZone: null });
  answer("q2", {});
  await rounds.hear(given());
  let [round] = await all(rounds);
  assert.deepEqual(rounds.canAskAgain(round), [0], "not the one that proved it, nor who has no phone, nor who may still answer");
  state.people = PEOPLE.map((p) => (p.id === "p3" ? { ...p, deviceId: "phone-chitra" } : p));
  state.allowed.push("phone-chitra");
  assert.deepEqual(rounds.canAskAgain(round), [0, 2]);
  await rounds.askAgain(round);
  assert.deepEqual(state.asked.slice(3).map((a) => a.deviceId), ["phone-asha", "phone-chitra"]);
  [round] = await all(rounds);
  assert.deepEqual(marks(round), [["Asha", "waiting"], ["Bilal", "present"], ["Chitra", "waiting"], ["", "waiting"]]);
  state.now = T0 + DAY + 1000;
  assert.deepEqual(rounds.canAskAgain(round), []);
});

test("rounds go when the rules say so, and those from before are taken over", async () => {
  const { storage, open } = desk();
  await storage.write("rounds site-a", [{ ...about({ id: "before", takenAt: T0 }), zoneId: undefined, asked: [{ deviceId: "phone-asha", queryId: "q9" }] }]);
  const rounds = open();
  await rounds.open(30 * DAY);
  await rounds.plan([about({ id: "old", tStart: T0 - 31 * DAY - 60, tEnd: T0 - 31 * DAY }), about({ id: "later", tStart: T0 + DAY, tEnd: T0 + 2 * DAY })]);
  assert.deepEqual((await all(rounds)).map((r) => r.id), ["old", "before", "later"], "in the order of their times");
  assert.equal(await storage.read("rounds site-a"), undefined);
  await open().open(30 * DAY);
  assert.deepEqual((await all(rounds)).map((r) => r.id), ["before", "later"]);
  assert.deepEqual((await rounds.between(T0 + 1, T0 + 3 * DAY)).map((r) => r.id), ["later"]);
  await rounds.remove(await all(rounds));
  assert.deepEqual(await all(rounds), []);
});

test("whoever looks on hears of every change", async () => {
  const { state, open } = desk();
  const rounds = open();
  let heard = 0;
  const stop = rounds.subscribe(() => (heard += 1));
  await rounds.plan([about()]);
  assert.ok(heard > 0);
  assert.equal(state.told, heard, "and so do this verifier's other tabs");
  rounds.changed();
  assert.equal(state.told, heard - 1, "but what another tab did isn't told back to it");
  const [before, version] = [heard, rounds.getVersion()];
  stop();
  await rounds.remove(await all(rounds));
  assert.equal(heard, before);
  assert.notEqual(rounds.getVersion(), version);
});
