// An attendance round: the same question to many phones, and the sheet it makes. A round and
// the names on it are kept in this browser (rounds.ts). Phones and the server never hear of
// either: to them, each question is one like any other.

import { csvText } from "#core/csv.ts";
import { sameShape, type Shape } from "#core/geo.ts";
import type { Level } from "#core/integrity.ts";
import type { RegisteredZone } from "#core/registry.ts";
import type { ResultJson } from "#core/wire.ts";
import { nameOf, whyDenied } from "../shared/answerText.ts";
import { areaText, clock, LEVEL, reasonText, REFUSED, sentence } from "../shared/format.ts";
import type { IconName } from "../shared/icons.ts";
import type { Tone } from "../shared/tone.ts";
import type { Check } from "./check.ts";
import type { Names } from "./people.ts";

export type Round = {
  id: string;
  zoneId?: string; // in the rules, where a planned round looks the zone up when it is asked
  zoneName: string;
  zone: Shape;
  purpose: string;
  parts: number;
  tStart: number;
  tEnd: number;
  who?: Who;
  note?: string;
  series?: string; // the same for all that were planned together
  takenAt: number | null; // null: planned, and not asked yet
  asked: Asked[];
};
export type Who = { group?: string; personId?: string; name?: string }; // nobody: everybody. The name is for showing

// One line of a round. The name is what it was when they were asked. Without a phone there is
// nobody to ask, and `problem` says so; or it is why the server didn't pass the question on.
export type Asked = {
  personId?: string;
  name?: string;
  number?: string;
  group?: string;
  deviceId: string; // "" without a phone
  queryId?: string;
  problem?: string;
  ended?: Ended; // what came of it: kept here, so a sheet stays whole after the answer is deleted
  byHand?: ByHand;
};
export type Ended = { mark: Mark; detail: string; level?: Level; score?: number };

// What the verifier says about somebody, whatever their phone showed. Both stay on the sheet.
export type ByHand = { mark: "present" | "absent" | "excused"; why: string; at: number };

// "elsewhere": it proved only that it was in a wider zone. "not-valid": the answer didn't pass
// this browser's own check. "gone": the server doesn't have the answer any more.
export type Mark = "present" | "elsewhere" | "no-proof" | "denied" | "refused" | "waiting" | "checking" | "not-valid" | "not-asked" | "gone";
export type Row = Pick<Asked, "deviceId" | "queryId" | "problem" | "byHand"> & {
  name: string;
  number: string;
  group: string;
  mark: Mark;
  ended?: Ended;
  answer?: ResultJson;
  check?: Check;
  wider?: Shape;
};

export function sheetOf(round: Round, answers: ReadonlyMap<string, ResultJson>, checks: Record<string, Check>, names: Names = {}): Row[] {
  return round.asked.map((asked) => {
    const { deviceId, queryId, problem, ended, byHand } = asked;
    const row = { deviceId, queryId, problem, byHand, name: asked.name || names[deviceId] || "", number: asked.number ?? "", group: asked.group ?? "" };
    if (ended) return { ...row, mark: ended.mark, ended };
    if (problem !== undefined) return { ...row, mark: "not-asked" };
    if (queryId === undefined) return { ...row, mark: "waiting" };
    const answer = answers.get(queryId);
    if (!answer) return { ...row, mark: "waiting" };
    const check = checks[queryId];
    return { ...row, answer, check, ...marked(answer, check, round.zone) };
  });
}

// What to keep of an answer, once it can't change any more and this browser has checked it.
export function endedWith(answer: ResultJson, check: Check | undefined, zone: Shape, zones: RegisteredZone[]): Ended | undefined {
  const found = marked(answer, check, zone);
  if (found.mark === "waiting" || found.mark === "checking" || (check?.state === "invalid" && check.again)) return undefined;
  const { assurance } = answer;
  const detail = detailOf({ deviceId: "", name: "", number: "", group: "", answer, check, ...found }, zones);
  return { mark: found.mark, detail, ...(assurance && { level: assurance.level, score: assurance.score }) };
}

// Whether somebody counts as there: by their phone's proof, unless the verifier says otherwise.
export const wasThere = ({ mark, byHand }: Pick<Row, "mark" | "byHand">): boolean => (byHand ? byHand.mark : mark) === "present";

function marked(answer: ResultJson, check: Check | undefined, zone: Shape): { mark: Mark; wider?: Shape } {
  const { state, answeredZone } = answer;
  if (state !== "proved" && state !== "denied") return { mark: state };
  if (!check || check.state === "checking") return { mark: "checking" };
  if (check.state === "invalid") return { mark: "not-valid" };
  if (state === "denied") return { mark: "denied" };
  return answeredZone && !sameShape(answeredZone, zone) ? { mark: "elsewhere", wider: answeredZone } : { mark: "present" };
}

// ---------------- in words ----------------

export const MARK: Record<Mark, string> = {
  present: "Present",
  elsewhere: "In a wider zone only",
  "no-proof": "No proof",
  denied: "Denied",
  refused: "Refused",
  waiting: "Waiting",
  checking: "Checking",
  "not-valid": "Not valid",
  "not-asked": "Not asked",
  gone: "Deleted",
};
export const BY_HAND: Record<ByHand["mark"], string> = { present: "Present", absent: "Absent", excused: "Excused" };

// How each looks as a badge.
export const LOOK: Record<Mark, { tone: Tone; icon: IconName }> = {
  present: { tone: "good", icon: "check" },
  elsewhere: { tone: "info", icon: "wide" },
  "no-proof": { tone: "plain", icon: "hidden" },
  denied: { tone: "bad", icon: "denied" },
  refused: { tone: "plain", icon: "lock" },
  waiting: { tone: "wait", icon: "clock" },
  checking: { tone: "wait", icon: "clock" },
  "not-valid": { tone: "bad", icon: "alert" },
  "not-asked": { tone: "plain", icon: "minus" },
  gone: { tone: "plain", icon: "trash" },
};
export const BY_HAND_LOOK: Record<ByHand["mark"], { tone: Tone; icon: IconName }> = {
  present: { tone: "good", icon: "edit" },
  absent: { tone: "bad", icon: "edit" },
  excused: { tone: "plain", icon: "edit" },
};

export function detailOf({ mark, ended, answer, check, wider, problem }: Row, zones: RegisteredZone[]): string {
  if (ended) return ended.detail;
  if (mark === "elsewhere" && wider) return `It proved it was in ${nameOf(zones, wider) ?? areaText(wider)}, the smallest zone it may answer for now.`;
  if (mark === "refused" && answer?.refusal) return sentence(REFUSED[answer.refusal]);
  if (mark === "denied" && answer?.assurance) return `The proof holds, but ${whyDenied(answer.assurance, answer.issuedAt)}.`;
  if (mark === "not-valid" && check?.state === "invalid") return check.reason;
  if (mark === "not-asked") return sentence(reasonText(problem));
  if (mark === "waiting" && answer) return `It has until ${clock(answer.expiresAt)}.`;
  return "";
}

export const whoText = ({ who }: Pick<Round, "who">) => who?.name ?? who?.group ?? "Everybody";

// ---------------- the sheet as a file ----------------

const two = (n: number) => String(n).padStart(2, "0");

// The local time, as spreadsheets everywhere read it.
export function stamp(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export const fileNameOf = ({ zoneName, tEnd }: Round) => `attendance-${zoneName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp(tEnd).slice(0, 10)}.csv`;

const HEADINGS = ["Name", "Number", "Group", "Phone", "Result", "Detail", "By hand", "Why", "Zone", "From", "To", "For", "Note", "Rating", "Question"];

// Rounds as lines of a spreadsheet, one for each person asked. What was set by hand has its own
// columns, so it can't pass for what a phone proved.
export function csvOf(sheets: readonly { round: Round; rows: Row[] }[], zones: RegisteredZone[]): string {
  const lines = sheets.flatMap(({ round, rows }) =>
    rows.map((row) => {
      const rating = row.ended?.level ? { level: row.ended.level, score: row.ended.score } : row.answer?.assurance;
      const { byHand } = row;
      return [
        ...[row.name, row.number, row.group, row.deviceId, MARK[row.mark], detailOf(row, zones), byHand ? BY_HAND[byHand.mark] : "", byHand?.why ?? ""],
        ...[round.zoneName, stamp(round.tStart), stamp(round.tEnd), round.purpose, round.note ?? "", rating ? `${LEVEL[rating.level]} ${rating.score}` : "", row.queryId ?? ""],
      ];
    }),
  );
  return csvText([HEADINGS, ...lines]);
}
