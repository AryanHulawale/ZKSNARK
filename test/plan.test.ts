// Planning rounds ahead: on the same days every week, or from a spreadsheet.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { RegisteredZone } from "../packages/core/src/registry.ts";
import type { Person } from "../apps/web/src/verifier/people.ts";
import { dateFrom, dayOf, mostAsked, orderIn, planFromFile, repeated, spanOf, summaryOf, timeFrom, toLookAt, weekOf } from "../apps/web/src/verifier/plan.ts";
import type { Asked, Round } from "../apps/web/src/verifier/sheet.ts";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime() / 1000;
const ZONES: RegisteredZone[] = [
  { zoneId: "hall", name: "Lecture hall", lat: 18.922, lon: 72.835, radiusMetres: 100 },
  { zoneId: "rao", name: "Mr Rao's home", lat: 18.93, lon: 72.84, radiusMetres: 100 },
];
const PEOPLE: Person[] = [
  { id: "p1", name: "Asha", number: "7", group: "Day" },
  { id: "p2", name: "Bilal", number: "8", group: "Day" },
  { id: "p3", name: "Bilal", number: "9", group: "Night" },
];

test("the same time on some days of the week, up to a date", () => {
  const weekdays = repeated({ date: "2026-12-30", from: "09:00", to: "17:30", days: [1, 2, 3, 4, 5], until: "2027-01-05" });
  assert.deepEqual(weekdays, [[12, 30], [12, 31], [1, 1], [1, 4], [1, 5]].map(([m, d]) => ({ tStart: at(m === 12 ? 2026 : 2027, m, d, 9), tEnd: at(m === 12 ? 2026 : 2027, m, d, 17, 30) })));
  assert.deepEqual(repeated({ date: "2026-12-30", from: "22:00", to: "06:00", days: [], until: "" }), [{ tStart: at(2026, 12, 30, 22), tEnd: at(2026, 12, 31, 6) }], "a night shift ends the next day");
  const mondays = repeated({ date: "2026-12-30", from: "09:00", to: "10:00", days: [1] as number[], until: "2027-01-11" });
  assert.deepEqual(mondays, [4, 11].map((d) => ({ tStart: at(2027, 1, d, 9), tEnd: at(2027, 1, d, 10) })), "the first day counts only if it is one of them");

  for (const [given, problem] of [
    [{ date: "", from: "09:00", to: "10:00" }, /day/],
    [{ date: "2026-12-30", from: "", to: "10:00" }, /time/],
    [{ date: "2026-12-30", from: "09:00", to: "09:00" }, /same/],
    [{ date: "2026-12-30", from: "09:00", to: "10:00", days: [1] as number[], until: "" }, /last day/],
    [{ date: "2026-12-30", from: "09:00", to: "10:00", days: [1] as number[], until: "2026-12-29" }, /before/],
    [{ date: "2026-12-30", from: "09:00", to: "10:00", days: [1] as number[], until: "2026-12-31" }, /none/i],
    [{ date: "2026-12-30", from: "09:00", to: "10:00", days: [1] as number[], until: "2028-12-31" }, /a year/],
  ] as const) assert.throws(() => repeated({ days: [], until: "", ...given, ...("days" in given && { days: given.days }) }), problem, JSON.stringify(given));
});

test("dates and times are read the way spreadsheets write them", () => {
  for (const text of ["2026-12-30", "2026/12/30", "2026-12-30 00:00:00", "30 Dec 2026", "30-Dec-26", "Dec 30, 2026", "30/12/2026", "30.12.26"]) assert.equal(dateFrom(text, "dmy"), "2026-12-30", text);
  assert.equal(dateFrom("12/30/2026", "mdy"), "2026-12-30");
  assert.equal(dateFrom("05/06/2026", "dmy"), "2026-06-05");
  assert.equal(dateFrom("05/06/2026", "mdy"), "2026-05-06");
  assert.equal(dateFrom("05.06.2026", "mdy"), "2026-06-05", "with full stops, the day is always first");
  for (const text of ["", "31/02/2026", "tomorrow", "30/12", "2026-13-01"]) assert.equal(dateFrom(text, "dmy"), undefined, text);
  for (const [text, time] of [["9:00", "09:00"], ["09.30", "09:30"], ["17:05:00", "17:05"], ["5 pm", "17:00"], ["12:15 AM", "00:15"], ["12 pm", "12:00"], ["0915", "09:15"]]) assert.equal(timeFrom(text), time, text);
  for (const text of ["", "25:00", "9:75", "13 pm", "noon"]) assert.equal(timeFrom(text), undefined, text);
});

test("a list of visits becomes one round for each line", () => {
  const file = [
    "Who,Zone,Date,From,To,For,Note",
    "7,Mr Rao's home,30/12/2026,09:00,09:45,Home visit,Morning care",
    "Night,lecture hall,30/12/2026,22:00,06:00,,",
    ",hall,31/12/2026,09:00,10:00,,",
    "Bilal,hall,31/12/2026,09:00,10:00,,",
    "Dev,hall,31/12/2026,09:00,10:00,,",
    "asha,Annexe,31/12/2026,09:00,10:00,,",
    "asha,hall,32/12/2026,09:00,ten,,",
    "asha,hall,31/12/2026,09:00,10:00,Payroll,",
  ].join("\n");
  const { rounds, problems } = planFromFile(file, { people: PEOPLE, zones: ZONES, purposes: ["Home visit", "Attendance"], order: "dmy" });
  assert.deepEqual(rounds.map((r) => [r.who, r.zoneId, r.zoneName, r.tStart, r.tEnd, r.purpose, r.note]), [
    [{ personId: "p1", name: "Asha" }, "rao", "Mr Rao's home", at(2026, 12, 30, 9), at(2026, 12, 30, 9, 45), "Home visit", "Morning care"],
    [{ group: "Night" }, "hall", "Lecture hall", at(2026, 12, 30, 22), at(2026, 12, 31, 6), "Home visit", undefined],
    [undefined, "hall", "Lecture hall", at(2026, 12, 31, 9), at(2026, 12, 31, 10), "Home visit", undefined],
  ], "nobody named: everybody");
  assert.deepEqual(problems, [
    "Line 5: 2 people are called Bilal. Use their number.",
    "Line 6: there is no person or group called Dev.",
    "Line 7: there is no zone called Annexe.",
    'Line 8: "32/12/2026" isn\'t a date, and "ten" isn\'t a time.',
    "Line 9: you aren't approved to ask for Payroll.",
  ]);
  assert.equal(new Set(rounds.map((r) => r.id)).size, 3);
  assert.equal(new Set(rounds.map((r) => r.series)).size, 1, "they can be taken back together");
  assert.ok(rounds.every((r) => r.takenAt === null && r.asked.length === 0 && r.parts === 1));
  assert.throws(() => planFromFile("a,b\n1,2", { people: [], zones: ZONES, purposes: ["x"], order: "dmy" }), /Zone, Date, From and To/);
});

test("a day holds the rounds that begin on it", () => {
  const noon = at(2026, 12, 30, 12);
  const { from, to } = dayOf(noon);
  assert.deepEqual([from, to], [at(2026, 12, 30), at(2026, 12, 31) - 1]);
  assert.deepEqual(dayOf(noon, 2), { from: at(2027, 1, 1), to: at(2027, 1, 2) - 1 });
  assert.deepEqual(dayOf(noon, -30).from, at(2026, 11, 30));
});

test("a round is summed up by how many were there", () => {
  const asked = (mark: string | null, byHand?: string): Asked => ({ deviceId: "x", queryId: "q", ...(mark && { ended: { mark, detail: "" } }), ...(byHand && { byHand: { mark: byHand, why: "", at: 0 } }) }) as Asked;
  const round = (...list: Asked[]) => ({ asked: list }) as Round;
  assert.deepEqual(summaryOf(round(asked("present"), asked("no-proof"), asked("denied"), asked(null), asked("no-proof", "present"), asked("present", "absent"), asked("no-proof", "excused"))), {
    there: 2, all: 7, open: 1, byHand: 3, denied: 1, excused: 1,
  });
});

test("weeks and months are those of a calendar", () => {
  assert.deepEqual(weekOf("2026-12-29", 1), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(weekOf("2026-12-27", 1)[0], "2026-12-21", "a Sunday ends a week that starts on Monday");
  assert.equal(weekOf("2026-12-27", 0)[0], "2026-12-27");
  const now = at(2026, 12, 29, 15);
  assert.deepEqual(spanOf("week", now, 1), { from: at(2026, 12, 28), to: at(2027, 1, 4) - 1 });
  assert.deepEqual(spanOf("last-week", now, 1), { from: at(2026, 12, 21), to: at(2026, 12, 28) - 1 });
  assert.deepEqual(spanOf("month", now, 1), { from: at(2026, 12, 1), to: at(2027, 1, 1) - 1 });
  assert.deepEqual(spanOf("last-month", at(2027, 1, 31, 9), 1), { from: at(2026, 12, 1), to: at(2027, 1, 1) - 1 });
});

test("a round is worth a look if it wasn't asked, or somebody on it is unaccounted for", () => {
  const phone = { deviceId: "a", queryId: "q" };
  const look = (standing: Parameters<typeof toLookAt>[1], ...asked: Asked[]) => toLookAt({ asked }, standing);
  assert.equal(look("missed"), true);
  assert.equal(look("planned"), false);
  assert.equal(look("done", { ...phone, ended: { mark: "present", detail: "" } }), false);
  assert.equal(look("done", { ...phone, ended: { mark: "present", detail: "" } }, { ...phone, ended: { mark: "no-proof", detail: "" } }), true);
  assert.equal(look("done", { deviceId: "", problem: "no-phone" }), true);
  assert.equal(look("done", { ...phone, ended: { mark: "no-proof", detail: "" }, byHand: { mark: "absent", why: "Sick", at: 1 } }), false, "somebody has seen to it");
  assert.equal(look("open", phone), false, "its answer may still come");
  assert.equal(look("open", phone, { ...phone, ended: { mark: "denied", detail: "" } }), true);
});

test("how many questions a day's rounds put to one phone", () => {
  const people = PEOPLE.map((p, i) => ({ ...p, deviceId: `phone-${i + 1}` }));
  const team = { people, allowed: new Set(["phone-1", "phone-2", "phone-4"]) };
  const round = (more: Partial<Round>): Round => ({ id: "r", zoneName: "", zone: ZONES[0], purpose: "", parts: 1, tStart: 1, tEnd: 2, takenAt: null, asked: [], ...more });
  assert.equal(mostAsked([], team), 0);
  assert.equal(mostAsked([round({}), round({ who: { group: "Day" } }), round({ who: { personId: "p1" } })], team), 3);
  assert.equal(mostAsked([round({ who: { personId: "p3" } })], team), 0, "without a phone there is nobody to ask");
  assert.equal(mostAsked([round({ takenAt: 3, asked: [{ deviceId: "phone-2", queryId: "q" }, { deviceId: "phone-1", problem: "over-budget" }] })], team), 1, "one that was asked counts for those it asked");
});

test("a file says itself how it writes its dates, if one of them can only mean one day", () => {
  const plan = (...dates: string[]) => orderIn(["Zone,Date,From,To", ...dates.map((date) => `Hall,${date},9,10`)].join("\n"));
  assert.equal(plan("05/06/2026", "30/12/2026"), "dmy");
  assert.equal(plan("05/06/2026", "12-30-26"), "mdy");
  assert.equal(plan("05/06/2026", "2026-12-30", "30 Dec 2026", "30.12.2026"), undefined, "none of these says anything about the first");
  assert.equal(plan("31/31/2026"), undefined);
});
