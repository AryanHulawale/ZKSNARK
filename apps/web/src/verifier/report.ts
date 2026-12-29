// What the rounds of some weeks say about each person: how often they were there, and whether
// their phone proved it or the verifier says so.

import { csvText } from "#core/csv.ts";
import type { Window } from "#core/protocol.ts";
import type { Person } from "./people.ts";
import type { Asked, Round } from "./sheet.ts";

export type Line = {
  id: string; // the person's, or their phone's if nobody has put a name to it
  name: string;
  number: string;
  group: string;
  rounds: number;
  proved: number;
  byHand: number; // present because the verifier says so
  noProof: number; // also those who couldn't be asked
  denied: number;
  absent: number; // because the verifier says so
  excused: number;
  seconds: number; // the time their phone proved throughout
};
type Count = "proved" | "byHand" | "noProof" | "denied" | "absent" | "excused";

// None while the answer is still on its way.
function countsAs({ byHand, ended, problem }: Asked): Count | undefined {
  if (byHand) return byHand.mark === "present" ? "byHand" : byHand.mark;
  if (!ended) return problem === undefined ? undefined : "noProof";
  if (ended.mark === "present") return "proved";
  return ended.mark === "denied" || ended.mark === "not-valid" ? "denied" : "noProof";
}

export function reportOf(rounds: readonly Round[], people: readonly Person[], group?: string): { lines: Line[]; open: number } {
  const byId = new Map(people.map((p) => [p.id, p]));
  const byPhone = new Map(people.flatMap((p) => (p.deviceId ? [[p.deviceId, p] as const] : [])));
  const lines = new Map<string, Line & { shown: Window[] }>();
  let open = 0;
  for (const round of rounds) {
    for (const asked of round.asked) {
      const person = asked.personId ? byId.get(asked.personId) : byPhone.get(asked.deviceId);
      const id = person?.id ?? asked.personId ?? asked.deviceId;
      const { name = "", number = "", group: theirs = "" } = person ?? asked;
      if (group !== undefined && theirs !== group) continue;
      const counted = countsAs(asked);
      if (!counted) {
        open += 1;
        continue;
      }
      const line = lines.get(id) ?? { id, name, number, group: theirs, rounds: 0, proved: 0, byHand: 0, noProof: 0, denied: 0, absent: 0, excused: 0, seconds: 0, shown: [] };
      line.rounds += 1;
      line[counted] += 1;
      if (counted === "proved" && round.parts > 1) line.shown.push(round);
      lines.set(id, line);
    }
  }
  const last = "\uffff";
  return {
    lines: [...lines.values()]
      .map(({ shown, ...line }) => ({ ...line, seconds: covered(shown) }))
      .sort((a, b) => (a.name || last).localeCompare(b.name || last, undefined, { numeric: true })),
    open,
  };
}

// The seconds in any of these times, each counted once.
function covered(times: readonly Window[]): number {
  let [seconds, until] = [0, Number.NEGATIVE_INFINITY];
  for (const { tStart, tEnd } of [...times].sort((a, b) => a.tStart - b.tStart)) {
    if (tEnd <= until) continue;
    seconds += tEnd - Math.max(tStart, until + 1) + 1;
    until = tEnd;
  }
  return seconds;
}

export function totalOf(lines: readonly Line[]): Omit<Line, "id" | "name" | "number" | "group"> {
  const total = { rounds: 0, proved: 0, byHand: 0, noProof: 0, denied: 0, absent: 0, excused: 0, seconds: 0 };
  for (const line of lines) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += line[key];
  return total;
}

// How often they were there, of the times they had to be; none if there were no such times.
export function shareThere({ rounds, proved, byHand, excused }: Pick<Line, "rounds" | "proved" | "byHand" | "excused">): number | undefined {
  return rounds > excused ? (proved + byHand) / (rounds - excused) : undefined;
}
export const percent = (share: number | undefined) => (share === undefined ? "" : `${Math.round(share * 100)}%`);
export const hours = (seconds: number) => Math.round(seconds / 36) / 100;

export function reportToCsv(lines: readonly Line[]): string {
  const head = ["Name", "Number", "Group", "Rounds", "Proved", "By hand", "No proof or not asked", "Denied", "Absent", "Excused", "There", "Hours shown"];
  return csvText([head, ...lines.map((l) => [l.name || l.id, l.number, l.group, l.rounds, l.proved, l.byHand, l.noProof, l.denied, l.absent, l.excused, percent(shareThere(l)), hours(l.seconds)])]);
}
