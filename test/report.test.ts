// A verifier's report over a month: how often each person was there, and how it is known.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Person } from "../apps/web/src/verifier/people.ts";
import { reportOf, reportToCsv, totalOf } from "../apps/web/src/verifier/report.ts";
import type { Asked, Mark, Round } from "../apps/web/src/verifier/sheet.ts";

const PEOPLE: Person[] = [
  { id: "p1", name: "Asha Rao", number: "7", group: "Day", deviceId: "a" },
  { id: "p2", name: "Bilal", number: "8", group: "Night", deviceId: "b" },
];
const asked = (who: Partial<Asked>, mark?: Mark, byHand?: "present" | "absent" | "excused"): Asked => ({
  deviceId: "", queryId: "q", ...who, ...(mark && { ended: { mark, detail: "" } }), ...(byHand && { byHand: { mark: byHand, why: "seen", at: 1 } }),
});
const ASHA = { personId: "p1", name: "Asha", group: "Day", deviceId: "a" };
const round = (tStart: number, tEnd: number, list: Asked[], parts = 1): Round => ({
  id: `${tStart}`, zoneName: "Hall", zone: { lat: 1, lon: 1, radiusMetres: 100 }, purpose: "Attendance", parts, tStart, tEnd, takenAt: tEnd, asked: list,
});

test("each person's rounds are counted by how they are known", () => {
  const rounds = [
    round(0, 99, [asked(ASHA, "present"), asked({ deviceId: "b" }, "present"), asked({ deviceId: "stranger" }, "no-proof")]),
    round(100, 199, [asked(ASHA, "no-proof"), asked({ ...ASHA, personId: "gone", name: "Chitra" }, "denied")]),
    round(200, 299, [asked(ASHA, "no-proof", "present"), asked({ personId: "p2", name: "Bilal" }, "not-asked", "excused")]),
    round(300, 399, [asked(ASHA, "present", "absent"), asked({ personId: "p2" }, "elsewhere")]),
    round(400, 499, [asked(ASHA)]),
    round(500, 599, [{ ...asked(ASHA), queryId: undefined, problem: "over-budget" }]),
  ];
  const { lines, open } = reportOf(rounds, PEOPLE);
  assert.deepEqual(lines.map(({ seconds: _, id: __, ...line }) => line), [
    { name: "Asha Rao", number: "7", group: "Day", rounds: 5, proved: 1, byHand: 1, noProof: 2, denied: 0, absent: 1, excused: 0 },
    { name: "Bilal", number: "8", group: "Night", rounds: 3, proved: 1, byHand: 0, noProof: 1, denied: 0, absent: 0, excused: 1 },
    { name: "Chitra", number: "", group: "Day", rounds: 1, proved: 0, byHand: 0, noProof: 0, denied: 1, absent: 0, excused: 0 },
    { name: "", number: "", group: "", rounds: 1, proved: 0, byHand: 0, noProof: 1, denied: 0, absent: 0, excused: 0 },
  ], "by the name they have now; a phone that got a name later counts as its owner's; nobody's phone last");
  assert.equal(open, 1, "an answer still on its way isn't counted, but said");
  assert.deepEqual(reportOf(rounds, PEOPLE, "Night").lines.map((l) => l.name), ["Bilal"]);

  const total = totalOf(lines);
  assert.deepEqual([total.rounds, total.proved, total.byHand, total.excused], [10, 2, 1, 1]);
  const [head, first, ...rest] = reportToCsv(lines).trim().split("\r\n");
  assert.equal(head, "Name,Number,Group,Rounds,Proved,By hand,No proof or not asked,Denied,Absent,Excused,There,Hours shown");
  assert.equal(first, "Asha Rao,7,Day,5,1,1,2,0,1,0,40%,0");
  assert.equal(rest[0], "Bilal,8,Night,3,1,0,1,0,0,1,50%,0", "somebody excused isn't missing");
});

test("the time shown is what the phone proved throughout, and no hour counts twice", () => {
  const rounds = [
    round(0, 3599, [asked(ASHA, "present")]),
    round(3600, 10_799, [asked(ASHA, "present")], 4),
    round(7200, 14_399, [asked(ASHA, "present")], 4),
    round(20_000, 23_599, [asked(ASHA, "no-proof", "present")], 4),
    round(30_000, 33_599, [asked(ASHA, "present")], 6),
    round(40_000, 43_599, [asked(ASHA, "present", "absent")], 6),
  ];
  assert.equal(reportOf(rounds, PEOPLE).lines[0].seconds, 10_800 + 3600, "one moment shows no time, and nor does a word");
});
