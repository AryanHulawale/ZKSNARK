// Rounds planned ahead: the same time on some days of the week, or the lines of a spreadsheet.
// Times are this computer's own: nine in the morning stays nine when the clocks change.

import { readTable } from "#core/csv.ts";
import { bareShape } from "#core/geo.ts";
import type { Window } from "#core/protocol.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { isoDay } from "../shared/format.ts";
import type { Person } from "./people.ts";
import { whoIsOn, type Standing, type Team } from "./rounds.ts";
import { wasThere, type Round, type Who } from "./sheet.ts";

const MOST_DAYS = 366;
const MOST_LINES = 5000;

const two = (n: number) => String(n).padStart(2, "0");
const secondsAt = (date: string, time: string) => Math.floor(new Date(`${date}T${time}:00`).getTime() / 1000);
const plusDays = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d + n);
};

// The local day a moment is in, or one some days before or after it.
export function dayOf(t: number, shift = 0): { from: number; to: number } {
  const start = plusDays(isoDay(new Date(t * 1000)), shift);
  return { from: start.getTime() / 1000, to: plusDays(isoDay(start), 1).getTime() / 1000 - 1 };
}

// The day a week starts on where this browser's user lives: 0 is Sunday.
export function firstDayOfWeek(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
}

// The seven days of the week that a day is in.
export function weekOf(date: string, first: number): string[] {
  const back = (plusDays(date, 0).getDay() - first + 7) % 7;
  return Array.from({ length: 7 }, (_, n) => isoDay(plusDays(date, n - back)));
}

export type Span = "week" | "last-week" | "month" | "last-month";

export function spanOf(span: Span, now: number, first: number): { from: number; to: number } {
  const today = new Date(now * 1000);
  const shift = span.startsWith("last") ? 1 : 0;
  const month = (n: number) => new Date(today.getFullYear(), today.getMonth() + n, 1).getTime() / 1000;
  if (span.endsWith("month")) return { from: month(-shift), to: month(1 - shift) - 1 };
  const start = weekOf(isoDay(today), first)[0];
  const week = (n: number) => plusDays(start, 7 * n).getTime() / 1000;
  return { from: week(-shift), to: week(1 - shift) - 1 };
}

// An end that isn't after the start is on the next day, as a night shift's is.
function windowOn(date: string, from: string, to: string): Window {
  return { tStart: secondsAt(date, from), tEnd: secondsAt(to > from ? date : isoDay(plusDays(date, 1)), to) };
}

export type Repeat = { date: string; from: string; to: string; days: number[]; until: string }; // days: 0 is Sunday; none of them: only once

export function repeated({ date, from, to, days, until }: Repeat): Window[] {
  if (!date) throw new Error("Choose the day.");
  if (!from || !to) throw new Error("Choose both times.");
  if (from === to) throw new Error("The start and the end are the same.");
  if (days.length === 0) return [windowOn(date, from, to)];
  if (!until) throw new Error("Choose the last day.");
  if (until < date) throw new Error("The last day comes before the first.");
  const windows: Window[] = [];
  for (let n = 0; ; n += 1) {
    const next = plusDays(date, n);
    if (isoDay(next) > until) break;
    if (n >= MOST_DAYS) throw new Error("Plan a year ahead at most.");
    if (days.includes(next.getDay())) windows.push(windowOn(isoDay(next), from, to));
  }
  if (windows.length === 0) throw new Error("None of these days falls between the two dates.");
  return windows;
}

// ---------------- from a spreadsheet ----------------

export type DateOrder = "dmy" | "mdy" | "ymd";

// How this browser's user writes a date: 30/12 or 12/30.
export function localOrder(): DateOrder {
  const parts = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date());
  const order = parts.flatMap(({ type }) => (type === "day" || type === "month" || type === "year" ? [type[0]] : [])).join("");
  return order === "mdy" || order === "ymd" ? order : "dmy";
}

const NUMBERS = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/;

// How a file writes its dates, if one of them can only be read one way.
export function orderIn(text: string): DateOrder | undefined {
  for (const { date } of readTable(text, COLUMNS).rows) {
    const [, first, sign, second] = NUMBERS.exec(date) ?? [];
    if (!sign || sign === "." || +first > 12 === +second > 12) continue;
    return +first > 12 ? "dmy" : "mdy";
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function dateFrom(text: string, order: DateOrder): string | undefined {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  const numbers = NUMBERS.exec(text);
  const dayFirst = /^(\d{1,2})[\s-]+([a-z]{3})[a-z]*\.?[\s,-]+(\d{4}|\d{2})$/i.exec(text);
  const monthFirst = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}|\d{2})$/i.exec(text);
  const month = (name: string) => MONTHS.indexOf(name.toLowerCase()) + 1;
  let [y, m, d] = [0, 0, 0];
  if (iso) [y, m, d] = iso.slice(1).map(Number);
  else if (numbers) [y, m, d] = order === "mdy" && numbers[2] !== "." ? [+numbers[4], +numbers[1], +numbers[3]] : [+numbers[4], +numbers[3], +numbers[1]];
  else if (dayFirst) [y, m, d] = [+dayFirst[3], month(dayFirst[2]), +dayFirst[1]];
  else if (monthFirst) [y, m, d] = [+monthFirst[3], month(monthFirst[1]), +monthFirst[2]];
  if (y < 100) y += 2000;
  const date = new Date(y, m - 1, d);
  return m > 0 && date.getMonth() === m - 1 && date.getDate() === d ? isoDay(date) : undefined;
}

export function timeFrom(text: string): string | undefined {
  const found = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([ap]m)?$/i.exec(text) ?? /^(\d{2})(\d{2})$/.exec(text) ?? /^(\d{1,2})()\s*([ap]m)$/i.exec(text);
  if (!found) return undefined;
  let hour = Number(found[1]);
  const half = found[3]?.toLowerCase();
  if (half && (hour < 1 || hour > 12)) return undefined;
  if (half) hour = (hour % 12) + (half === "pm" ? 12 : 0);
  const minute = Number(found[2]);
  return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : undefined;
}

const COLUMNS = {
  who: ["who", "name", "person", "employee", "employee no", "number", "worker", "carer", "caregiver", "guard", "driver", "technician", "group", "team", "class", "crew"],
  zone: ["zone", "where", "place", "site", "location", "client", "customer", "stop", "checkpoint"],
  date: ["date", "day", "start date"],
  from: ["from", "start", "start time", "starts", "begin"],
  to: ["to", "end", "end time", "ends", "until"],
  purpose: ["for", "what for", "purpose", "service", "type of service"],
  note: ["note", "notes", "remark", "remarks", "comment", "job", "job no", "reference"],
};

const same = (a: string, b: string) => a.toLowerCase() === b.trim().toLowerCase();

function whoIs(text: string, people: readonly Person[]): Who | undefined | string {
  if (!text) return undefined;
  const byNumber = people.filter((p) => p.number && same(p.number, text));
  const found = byNumber.length > 0 ? byNumber : people.filter((p) => same(p.name, text));
  if (found.length === 1) return { personId: found[0].id, name: found[0].name };
  if (found.length > 1) return byNumber.length > 0 ? `${found.length} people have the number ${text}` : `${found.length} people are called ${text}. Use their number`;
  const group = people.find((p) => p.group && same(p.group, text))?.group;
  return group ? { group } : `there is no person or group called ${text}`;
}

export function planFromFile(
  text: string,
  { people, zones, purposes, order }: { people: readonly Person[]; zones: readonly RegisteredZone[]; purposes: readonly string[]; order: DateOrder },
): { rounds: Round[]; problems: string[] } {
  const { rows, missing } = readTable(text, COLUMNS);
  if (missing.some((column) => ["zone", "date", "from", "to"].includes(column))) throw new Error("The file needs the columns Zone, Date, From and To in its first line. Who, For and Note are optional.");
  if (rows.length > MOST_LINES) throw new Error(`The file has ${rows.length} lines. Plan up to ${MOST_LINES} at a time.`);
  const series = crypto.randomUUID();
  const rounds: Round[] = [];
  const problems: string[] = [];
  for (const row of rows) {
    const bad = (problem: string) => void problems.push(`Line ${row.line}: ${problem}.`);
    const who = whoIs(row.who, people);
    const zone = zones.find((z) => same(z.name, row.zone) || same(z.zoneId, row.zone));
    const [date, from, to] = [dateFrom(row.date, order), timeFrom(row.from), timeFrom(row.to)];
    const purpose = row.purpose ? purposes.find((p) => same(p, row.purpose)) : purposes[0];
    if (typeof who === "string") bad(who);
    else if (!zone) bad(row.zone ? `there is no zone called ${row.zone}` : "it says no zone");
    else if (!date || !from || !to) {
      const wrong = [!date && `"${row.date}" isn't a date`, ...[row.from, row.to].map((time, i) => ![from, to][i] && `"${time}" isn't a time`)].filter(Boolean);
      bad(wrong.length < 3 ? wrong.join(", and ") : `${wrong[0]}, ${wrong[1]}, and ${wrong[2]}`);
    } else if (from === to) bad("it starts and ends at the same time");
    else if (!purpose) bad(`you aren't approved to ask for ${row.purpose}`);
    else rounds.push(plannedRound({ zone, purpose, parts: 1, who, note: row.note || undefined, series }, windowOn(date, from, to)));
  }
  return { rounds, problems };
}

export function plannedRound(about: { zone: RegisteredZone; purpose: string; parts: number; who?: Who; note?: string; series?: string }, time: Window): Round {
  const { zone, ...rest } = about;
  return { id: crypto.randomUUID(), zoneId: zone.zoneId, zoneName: zone.name, zone: bareShape(zone), ...rest, ...time, takenAt: null, asked: [] };
}

// ---------------- how it went ----------------

export function summaryOf({ asked }: Pick<Round, "asked">) {
  const marks = asked.map(({ queryId, problem, ended, byHand }) => ({ mark: ended?.mark ?? (problem === undefined ? ("waiting" as const) : ("not-asked" as const)), byHand, queryId }));
  const count = (test: (m: (typeof marks)[number]) => boolean) => marks.filter(test).length;
  return {
    there: count(wasThere),
    all: marks.length,
    open: count((m) => m.mark === "waiting" && !m.byHand),
    byHand: count((m) => m.byHand !== undefined),
    denied: count((m) => !m.byHand && (m.mark === "denied" || m.mark === "not-valid")),
    excused: count((m) => m.byHand?.mark === "excused"),
  };
}

// Whether somebody should look at a round: it wasn't asked in time, or a person on it didn't
// prove that they were there and nobody has said why.
export function toLookAt({ asked }: Pick<Round, "asked">, standing: Standing): boolean {
  return standing === "missed" || asked.some((a) => !a.byHand && (a.problem !== undefined || (a.ended !== undefined && a.ended.mark !== "present")));
}

// How many questions some rounds put to the phone that gets the most of them. The rules set how
// many an organisation may ask one phone in a day, and the rest are turned down.
export function mostAsked(rounds: readonly Round[], team: Team): number {
  const questions = new Map<string, number>();
  for (const { who, takenAt, asked } of rounds) {
    for (const { deviceId, queryId } of takenAt === null ? whoIsOn(who, team) : asked) {
      if (deviceId && (takenAt === null || queryId)) questions.set(deviceId, (questions.get(deviceId) ?? 0) + 1);
    }
  }
  return Math.max(0, ...questions.values());
}
