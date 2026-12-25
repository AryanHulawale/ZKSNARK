// An attendance round: the same question to many phones, and the sheet it makes. A round and
// the names on it are kept in this browser. Phones and the server never hear of either: to
// them, each question is one like any other.

import type { DeviceKeys } from "#core/device.ts";
import { sameShape, type Shape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import type { ResultJson } from "#core/wire.ts";
import { nameOf, whyDenied } from "../shared/answerText.ts";
import { areaText, clock, LEVEL, reasonText, REFUSED, sentence } from "../shared/format.ts";
import { api } from "../shared/http.ts";
import type { IconName } from "../shared/icons.ts";
import type { Tone } from "../shared/tone.ts";
import type { Check } from "./check.ts";
import { signedQuestion, storage } from "./signer.ts";

export type Round = {
  id: string;
  zoneName: string;
  zone: Shape;
  purpose: string;
  parts: number;
  tStart: number;
  tEnd: number;
  takenAt: number;
  asked: { deviceId: string; queryId?: string; problem?: string }[]; // a problem: why the server didn't pass it on
};

// "elsewhere": it proved only that it was in a wider zone. "not-valid": the answer didn't pass
// this browser's own check.
export type Mark = "present" | "elsewhere" | "no-proof" | "denied" | "refused" | "waiting" | "checking" | "not-valid" | "not-asked";
export type Row = { deviceId: string; name: string; mark: Mark; answer?: ResultJson; check?: Check; wider?: Shape; problem?: string };

const MAX_ROUNDS = 30;

type Asker = { keys: DeviceKeys; verifierId: string; headers: Record<string, string> };

// Put a round's question to each phone in turn, telling after each how far it is. False if
// the token has stopped working.
export async function askAll(round: Round, { keys, verifierId, headers }: Asker, deviceIds: string[], onAsked: (round: Round) => void): Promise<boolean> {
  const { zone, purpose, parts, tStart, tEnd } = round;
  for (const deviceId of deviceIds) {
    const body = await signedQuestion(keys, { verifierId, deviceId, side: "inside", zone, purpose, parts, tStart, tEnd });
    const reply = await api<ResultJson & { reason?: string }>("POST", "/api/queries", { headers, body });
    if (reply.status === 401) return false;
    const asked = reply.status === 201 ? { deviceId, queryId: reply.body.queryId } : { deviceId, problem: reply.body?.reason ?? "" };
    round = { ...round, asked: [...round.asked, asked] };
    onAsked(round);
  }
  return true;
}

export function sheetOf(round: Round, answers: ReadonlyMap<string, ResultJson>, checks: Record<string, Check>, names: Record<string, string>): Row[] {
  return round.asked.map(({ deviceId, queryId, problem }) => {
    const row = { deviceId, name: names[deviceId] ?? "" };
    if (queryId === undefined) return { ...row, mark: "not-asked", problem };
    const answer = answers.get(queryId);
    if (!answer) return { ...row, mark: "waiting" };
    const check = checks[queryId];
    return { ...row, answer, check, ...marked(answer, check, round.zone) };
  });
}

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
};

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
};

export function detailOf({ mark, answer, check, wider, problem }: Row, zones: RegisteredZone[]): string {
  if (mark === "elsewhere" && wider) return `It proved it was in ${nameOf(zones, wider) ?? areaText(wider)}, the smallest zone it may answer for now.`;
  if (mark === "refused" && answer?.refusal) return sentence(REFUSED[answer.refusal]);
  if (mark === "denied" && answer?.assurance) return `The proof holds, but ${whyDenied(answer.assurance, answer.issuedAt)}.`;
  if (mark === "not-valid" && check?.state === "invalid") return check.reason;
  if (mark === "not-asked") return sentence(reasonText(problem));
  if (mark === "waiting" && answer) return `It has until ${clock(answer.expiresAt)}.`;
  return "";
}

// ---------------- the sheet as a file ----------------

const two = (n: number) => String(n).padStart(2, "0");

function stamp(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

// A spreadsheet takes a cell that starts with one of these for a formula, and a phone's id may.
const cell = (text: string) => {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export const fileNameOf = ({ zoneName, tEnd }: Round) => `attendance-${zoneName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp(tEnd).slice(0, 10)}.csv`;

export function csvOf(round: Round, rows: Row[], say: (row: Row) => string): string {
  const lines = rows.map((row) => {
    const rating = row.answer?.assurance;
    return [row.name, row.deviceId, say(row), round.zoneName, stamp(round.tStart), stamp(round.tEnd), round.purpose, rating ? `${LEVEL[rating.level]} ${rating.score}` : ""];
  });
  return [["Name", "Phone", "Result", "Zone", "From", "To", "For", "Rating"], ...lines].map((line) => `${line.map(cell).join(",")}\r\n`).join("");
}

// ---------------- kept in this browser ----------------

export const loadRounds = async (verifierId: string) => (await storage.read<Round[]>(`rounds ${verifierId}`)) ?? [];
export const saveRounds = (verifierId: string, rounds: Round[]) => storage.write(`rounds ${verifierId}`, rounds.slice(0, MAX_ROUNDS));
export type Names = Record<string, string>; // what this verifier calls each phone, by its id
export const loadNames = async (verifierId: string) => (await storage.read<Names>(`names ${verifierId}`)) ?? {};
export const saveNames = (verifierId: string, names: Names) => storage.write(`names ${verifierId}`, names);
