// What people who can't see the whole audit log can check about it: a phone, a verifier, or
// anybody with a receipt.
//
// The server builds a hash tree over the log's entries (hashTree.ts), and at most once a
// minute it signs how far the log has come: a head. The key it signs with is named in the
// rules the authorizer signs. With a head and a few hashes more, anyone can check
//   - that an entry is in the log, in its place, word for word;
//   - that the log only grew: that it begins with everything the last head covered. If it
//     doesn't, the two heads show that to anybody, since the server signed both.
// As the phones' batches are on record as well, "this batch was there before the question"
// is no longer the server's word: it is the order of two entries.
//
// What this can't show is that the server passed on or wrote down everything it should have.
// It could hold a question back until its verifier first looks for it in the log. A
// verifier's own browser doesn't leave it that time: the server names the question's entry
// when it takes the question, and the entry's hash covers everything before it.

import { hashText, isWhole, type AuditEntry } from "./audit.ts";
import { commitmentMessage, type SignedCommitment } from "./commitment.ts";
import { verifySignature } from "./device.ts";
import { isContinued, isIncluded, leafHash, rootOver } from "./hashTree.ts";
import { isLate } from "./integrity.ts";
import type { ResultJson } from "./wire.ts";

export type LogHead = { size: number; root: string; time: number };
export type SignedHead = LogHead & { signature: string };

// The log's key and its latest head. `growth` shows that it continues the head of the size
// the reader named; null if that reader has seen a longer log than this, or named none.
export type LogJson = { key: string; head: SignedHead; growth: string[] | null };

// An entry with the hashes that lead from it to the head; null until a head covers it.
export type Recorded = AuditEntry & { path: string[] | null };

// The entries about a phone, or about a verifier, newest first.
export type OwnLogJson = LogJson & { entries: Recorded[] };

// The log's part in one answer: the question, how it ended, the entries that put the
// batches behind it on record, and where in those each batch is.
export type BatchPlace = { root: string; entry: number; index: number; path: string[] };
export type LoggedJson = { head: SignedHead; question: Recorded; answer: Recorded; batches: Recorded[]; places: BatchPlace[] };

export const headMessage = (h: LogHead) => ["queryguard/log-head/v1", h.size, h.root, h.time].join("\n");
export const verifyHead = (logKey: string, h: SignedHead) => verifySignature(logKey, headMessage(h), h.signature);

// What stands for a batch in the log: a hash of everything the phone signed about it.
export const batchText = (c: SignedCommitment) => [commitmentMessage(c), c.signature].join("\n");
export const batchHash = (c: SignedCommitment) => hashText(batchText(c));

// Whether the log a head stands for holds exactly this entry, in its place.
export async function isRecorded(entry: Recorded, head: LogHead): Promise<boolean> {
  return entry.path !== null && (await isWhole(entry)) && isIncluded(await leafHash(entry.hash), entry.seq - 1, head.size, entry.path, head.root);
}

// Whether a head is about this very log, for somebody who has all of it: the authorizer, who
// can tell that way that everybody else is shown the same.
export async function matchesHead(log: readonly AuditEntry[], head: LogHead): Promise<boolean> {
  if (log.length < head.size) return false;
  return (await rootOver(await Promise.all(log.slice(0, head.size).map((e) => leafHash(e.hash))))) === head.root;
}

// ---------------- has the log only grown? ----------------

// The last head somebody checked, for them to keep, and since when they have checked.
export type Seen = { key: string; head: SignedHead; since: number };
export type LogProblem = "no-key" | "other-key" | "bad-signature" | "old" | "rewritten";
export type Followed = { ok: true; seen: Seen } | { ok: false; problem: LogProblem; heads?: [SignedHead, SignedHead] };

const MAX_HEAD_AGE = 600; // s: an older head could be a way to hide what came after it

// Take the head the server offers now, if it is signed by the key in the rules and continues
// the one seen before. Rules that name another key are about another log.
export async function follow(seen: Seen | undefined, offered: LogJson, logKey: string | undefined, now: number): Promise<Followed> {
  const { key, head, growth } = offered;
  if (logKey === undefined) return { ok: false, problem: "no-key" };
  if (key !== logKey) return { ok: false, problem: "other-key" };
  if (!(await verifyHead(logKey, head))) return { ok: false, problem: "bad-signature" };
  const before = seen?.key === logKey ? seen.head : undefined;
  if (before && !(growth && (await isContinued(before, head, growth)))) return { ok: false, problem: "rewritten", heads: [before, head] };
  if (now - head.time > MAX_HEAD_AGE) return { ok: false, problem: "old" };
  return { ok: true, seen: { key, head, since: before && seen ? seen.since : now } };
}

// ---------------- one's own part of it ----------------

// How many of its latest entries a phone, or a verifier, is sent.
export const OWN_ENTRIES = 200;

const SETTLED = 900; // s: how long after a question's entry somebody may still have it on their mind: until it closed, and a clock that is off

// What somebody finds when they read their own part of the log. `heads` are two heads that
// can't both be true, both signed by the server: the proof that it changed its log.
export type LogReading = {
  at: number;
  since: number; // when they began to follow it
  key: string; // that signs the log
  head: SignedHead;
  entries: Recorded[];
  waiting: number; // entries the next signature will cover
  problem: LogProblem | "changed" | "missing" | null;
  wrong: number[]; // entries that aren't in the signed log the way they are shown
  missing: string[]; // questions they know of that it should list, and doesn't
  heads: [SignedHead, SignedHead] | null;
};

// `questions` are the ones the reader had to do with itself, and when.
export async function readOwnLog(
  offered: OwnLogJson,
  known: { seen?: Seen; logKey: string | undefined; now: number; questions: { queryId: string; time: number }[] },
): Promise<{ reading: LogReading; seen: Seen | undefined }> {
  const { key, head, entries } = offered;
  const { seen, logKey, now, questions } = known;
  const followed = await follow(seen, offered, logKey, now);
  const none = { at: now, since: seen?.since ?? now, key, head, entries, waiting: 0, wrong: [], missing: [], heads: null };
  if (!followed.ok) return { reading: { ...none, problem: followed.problem, heads: followed.heads ?? null }, seen };

  const { since } = followed.seen;
  const covered = entries.filter((e) => e.path !== null);
  const recorded = await Promise.all(covered.map((e) => isRecorded(e, head)));
  const wrong = covered.filter((_, i) => !recorded[i]).map((e) => e.seq);
  const listed = new Set(entries.flatMap((e) => (e.type === "question" ? [about(e).queryId] : [])));
  // A full list may have left older ones out.
  const from = entries.length < OWN_ENTRIES ? since : Math.max(since, entries[entries.length - 1].time + SETTLED);
  const missing = questions.filter((q) => q.time >= from && !listed.has(q.queryId)).map((q) => q.queryId);
  const problem = wrong.length > 0 ? "changed" : missing.length > 0 ? "missing" : null;
  return { reading: { ...none, since, waiting: entries.length - covered.length, problem, wrong, missing }, seen: followed.seen };
}

// ---------------- one answer ----------------

export type LogVerdict = { valid: true; head: SignedHead; entry: number } | { valid: false; reason: string };

const refuse = (reason: string): LogVerdict => ({ valid: false, reason });

// Check the log's part in an answer that checkAnswer() accepts, or that had no proof: the
// question and how it ended are on record as the verifier sees them, the batches behind the
// proofs and the site code were on record before the question, and a step-up's after it.
export async function checkLogged(result: ResultJson, logged: LoggedJson, logKey: string | undefined): Promise<LogVerdict> {
  if (logKey === undefined) return refuse("The rules don't name the key that signs the server's log.");
  try {
    const { head, question, answer, batches, places } = logged;
    if (!(await verifyHead(logKey, head))) return refuse("The signature on the server's log isn't by the key in the rules.");
    for (const entry of [question, answer, ...batches]) {
      if (!(await isRecorded(entry, head))) return refuse(`Entry ${entry.seq} isn't in the log the server signed.`);
    }
    if (question.type !== "question" || about(question).queryId !== result.queryId) return refuse("The log doesn't have the question where the server says.");
    if (result.logged && (result.logged.seq !== question.seq || result.logged.hash !== question.hash)) {
      return refuse("The question's entry in the log isn't the one the server named when you asked.");
    }
    if (!endsLike(answer, result)) return refuse("The log says something else about how it ended.");

    // The number of the entry a batch is on record in.
    const recordOf = async (c: SignedCommitment | null | undefined): Promise<number | undefined> => {
      const place = c && places.find((p) => p.root === c.root);
      const entry = place && batches.find((b) => b.seq === place.entry);
      if (!place || entry?.type !== "batches") return undefined;
      const { root, count } = about(entry) as { root: string; count: number };
      return (await isIncluded(await leafHash(await batchHash(c)), place.index, count, place.path, root)) ? entry.seq : undefined;
    };
    const { evidence, assurance } = result;
    for (const c of evidence ? [...evidence.commitments, ...(evidence.site ? [evidence.site.commitment] : [])] : []) {
      const entry = await recordOf(c);
      if (entry === undefined) return refuse("A batch behind the answer isn't on record in the log.");
      if (entry > question.seq) return refuse("A batch behind the answer came only after the question was asked.");
      const { time } = batches.find((b) => b.seq === entry)!;
      if (assurance?.late?.includes(c.root) && !isLate({ tTo: c.tTo, receivedAt: time })) {
        return refuse("A batch behind the answer is called late, and the log had it in time.");
      }
    }
    if (assurance?.stepUp) {
      const entry = await recordOf(evidence?.stepUp);
      if (entry === undefined) return refuse("The fresh batch behind the step-up isn't on record in the log.");
      if (entry < question.seq) return refuse("The fresh batch behind the step-up was there before the question.");
      if (entry > answer.seq) return refuse("The fresh batch behind the step-up came after the answer.");
    }
    return { valid: true, head, entry: question.seq };
  } catch {
    return refuse("The log's part couldn't be checked: some of it is malformed.");
  }
}

const about = (entry: AuditEntry) => JSON.parse(entry.details) as Record<string, unknown>;

// A question ends with an answer, or when the phone's owner stops the verifier.
function endsLike(entry: AuditEntry, { queryId, state, proofs }: ResultJson): boolean {
  const d = about(entry);
  if (entry.type === "consent") return state === "no-proof" && Array.isArray(d.closed) && d.closed.includes(queryId);
  if (entry.type !== "answer" || d.queryId !== queryId || d.state !== state) return false;
  return JSON.stringify(d.roots ?? null) === JSON.stringify(proofs?.map((p) => p.root) ?? null);
}
