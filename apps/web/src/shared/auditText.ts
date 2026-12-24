// An audit entry in plain words, for the admin console, a verifier's own history, and a
// phone's owner.

import type { AuditEntry } from "#core/audit.ts";
import type { Level } from "#core/integrity.ts";
import type { LoggedJson, LogProblem, LogReading } from "#core/log.ts";
import type { RefusalReason, Side } from "#core/protocol.ts";
import { zoneOf, type RegisteredZone } from "#core/registry.ts";
import type { Shape } from "#core/geo.ts";
import type { QueryState } from "#core/wire.ts";
import { areaText, clock, dayClock, headcountReason, LEVEL, plural, reasonText, REFUSED, sentence, shortId } from "./format.ts";

// Every field any type of entry has; which ones are there depends on the type.
type Details = {
  verifierId: string;
  deviceId: string;
  version: number;
  zones: number;
  verifiers: number;
  action: "grant" | "revoke";
  closed?: string[]; // the ids of the questions it closed
  zone: Shape;
  side: Side;
  parts: number;
  purpose: string;
  tStart: number;
  tEnd: number;
  state: QueryState;
  reason: string;
  zoneId?: string;
  rating?: { level: Level; score: number };
  site?: "seen" | "missing";
  headcountId?: string;
  phones: number;
  count: number | null;
  permissions: number;
  batches: number;
  answers: number;
};

// What the log's part in an answer shows (checkLogged), and what is missing without it.
export function onRecordText({ question, batches }: LoggedJson): string {
  const before = batches.filter((b) => b.seq < question.seq).length > 0;
  return `The ${before ? "phone's batch was on record before the question, which is" : "question is"} entry ${question.seq} of the server's log.`;
}
export const ORDER_UNSHOWN = "This doesn't hold the log's part, so that the phone's batch was there before the question is the server's word.";

// What is wrong with the server's log as a whole.
export const LOG_PROBLEM: Record<LogProblem, string> = {
  "no-key": "The rules don't name the key this server signs its log with, so only the admin can check it. The next edition the admin publishes will name it.",
  "other-key": "This server signs its log with another key than the rules name, so the log can't be checked.",
  "bad-signature": "The server's signature on its log doesn't match. Don't rely on it until you know why.",
  old: "The server's last signature on its log is more than ten minutes old, so it may be leaving out what came after.",
  rewritten: "The server changed its log: it no longer begins with everything that was in it before. Its signature is on both versions, so it can't deny either.",
};

const listed = (seqs: number[]) => (seqs.length === 1 ? `Entry ${seqs[0]} isn't` : `Entries ${seqs.slice(0, -1).join(", ")} and ${seqs[seqs.length - 1]} aren't`);

// What somebody found when they read their own part of the log. `whose` is who had to do
// with the questions in it: "this phone answered", or "you asked".
export function readingText({ at, since, problem, wrong, missing, waiting }: LogReading, whose: string): string {
  if (problem === "changed") return `${listed(wrong)} in the signed log the way the server shows ${wrong.length === 1 ? "it" : "them"}.`;
  if (problem === "missing") return `The log leaves out ${plural(missing.length, `question ${whose}`, `questions ${whose}`)}.`;
  if (problem) return LOG_PROBLEM[problem];
  const grown = since < at ? `, and since ${dayClock(since)} the log has only grown` : "";
  const newer = waiting > 0 ? ` ${plural(waiting, "newer entry", "newer entries")} will be covered by its next signature, about a minute from now.` : "";
  return `Checked at ${clock(at)}: every entry here is in the server's signed log word for word${grown}.${newer}`;
}

// A log that can't be checked is no proof that somebody changed it.
export const isAlarming = ({ problem }: LogReading) => problem !== null && !["no-key", "other-key", "old"].includes(problem);

// `zones` are the registered ones, which are called by their names. With `own`, for the
// owner of the phone it is about.
export function entryText(entry: AuditEntry, nameOf: (verifierId: string) => string, zones: RegisteredZone[], own = false): string {
  const d = JSON.parse(entry.details) as Details;
  const area = () => zoneOf({ zones }, d.zone)?.name ?? areaText(d.zone);
  const deviceId = entry.phone?.deviceId ?? d.deviceId; // the second in entries from before they held a hash
  const phone = own ? "this phone" : deviceId ? `phone ${shortId(deviceId)}` : "a phone no longer on record";
  const owner = own ? "You" : `The owner of ${phone}`;
  const who = d.verifierId ? nameOf(d.verifierId) : "";
  switch (entry.type) {
    case "authorizer":
      return "A browser became the admin.";
    case "registry":
      return `Edition ${d.version} published: ${plural(d.zones, "zone")}, ${plural(d.verifiers, "approved verifier")}.`;
    case "consent":
      if (d.action === "grant") return `${owner} let ${who} ask.`;
      return `${owner} stopped ${who} asking${d.closed ? `, which closed ${plural(d.closed.length, "open question")}` : ""}.`;
    case "batches":
      return `${plural(d.count ?? 0, "sealed batch", "sealed batches")} from phones put on record.`;
    case "erasure":
      return `${owner} had it erased: ${plural(d.permissions, "permission")} and ${plural(d.batches, "batch", "batches")} deleted, ${
        d.answers ? `${plural(d.answers, "answer")} kept for those who asked` : "nothing kept"
      }.`;
    case "question":
      return `${who} asked ${phone} whether it was ${d.side} ${area()}${timeText(d)}, for “${d.purpose}”.`;
    case "headcount":
      return `${who} asked for a headcount of ${area()}${timeText({ ...d, parts: 1 })}, for “${d.purpose}”. ${plural(d.phones, "phone")} could be counted.`;
    case "counted":
      return `${who}'s headcount closed: ${d.count === null ? "too few phones to say how many" : `at least ${plural(d.count, "phone")}`}.`;
    case "refusal":
      if (d.headcountId) return `The server turned away a headcount from ${who}: ${headcountReason(d.reason)}.`;
      return `The server turned away a question from ${who} about ${phone}: ${reasonText(d.reason)}.`;
    case "answer":
      if (d.state === "no-proof") return `${who} got no proof from ${phone}.`;
      return sentence(`${phone} answered ${who}: ${answerText(d, zones)}`);
  }
}

function timeText({ parts, tStart, tEnd }: Details): string {
  const time = `from ${dayClock(tStart)} to ${clock(tEnd)}`;
  return parts > 1 ? ` in each of ${parts} equal parts of the time ${time}` : `, ${time}`;
}

const SITE = { seen: ", with a site code", missing: ", without the site code it needs" };

function answerText(d: Details, zones: RegisteredZone[]): string {
  const rated = `${d.rating ? `, rated ${LEVEL[d.rating.level]} ${d.rating.score}` : ""}${d.site ? SITE[d.site] : ""}`;
  const zone = zones.find((z) => z.zoneId === d.zoneId)?.name ?? `zone ${d.zoneId}`;
  if (d.state === "proved") return `proved, for ${zone}${rated}`;
  if (d.state === "denied") return `a proof for ${zone}, denied by the gate${rated}`;
  return `refused, because ${REFUSED[d.reason as RefusalReason]}`;
}
