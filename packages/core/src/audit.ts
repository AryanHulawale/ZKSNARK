// The audit log (phase 5): every edition of the registry, consent, question, refusal,
// answer and headcount, each entry carrying the hash of the one before it. Changing,
// dropping or adding an entry breaks every hash after it. Right before an entry is
// written, the phones' batches that came since the last one are put on record too, as the
// root of a hash tree over them, so the log shows which batches were there before a question.
//
// The server keeps the log, and hashes can be recomputed: a dishonest server could rewrite
// the end of the log and make it fit. Two things stand in its way. The admin's browser
// remembers the last head it saw, and any rewriting up to there no longer leads to that
// head. And the server signs how far the log has come about once a minute, which phones and
// verifiers check without seeing the rest of the log (log.ts).
//
// The log never holds a coordinate of a phone: only zones asked about and answers. Nor does
// it hold a phone's id, since what is in it can't be taken out again: only a salted hash of
// it, another one in each entry. The id and the salt are kept beside the entry. When a
// phone is erased they go, and nothing is left that ties the entry to it.

import { sha256, toBase64url } from "./bytes.ts";

export type AuditType = "authorizer" | "registry" | "consent" | "batches" | "question" | "refusal" | "answer" | "headcount" | "counted" | "erasure";
export type PhoneRef = { deviceId: string; salt: string };
export type AuditEntry = {
  seq: number; // 1, 2, 3, …
  time: number;
  type: AuditType;
  details: string; // one line of JSON, hashed exactly as stored
  prevHash: string;
  hash: string;
  phone?: PhoneRef; // which phone the hash in `details` stands for, for those who may know
};
export type AuditHead = { seq: number; hash: string };

// What the first entry follows.
export const NO_HEAD: AuditHead = { seq: 0, hash: "" };

// The text an entry's hash is made of. `details` comes last and is JSON, which holds no
// raw line breaks, so nothing inside it can pass for another field.
export function auditText(e: Omit<AuditEntry, "hash">): string {
  return ["queryguard/audit/v1", e.seq, e.time, e.type, e.prevHash, e.details].join("\n");
}

// The same for the hash that stands for a phone in an entry.
export const phoneText = ({ deviceId, salt }: PhoneRef) => ["queryguard/log-phone/v1", deviceId, salt].join("\n");

export const hashText = async (text: string) => toBase64url(await sha256(new TextEncoder().encode(text)));

// Whether an entry's hash is the one its text gives, and the phone the one it stands for.
export async function isWhole(entry: AuditEntry): Promise<boolean> {
  if (entry.hash !== (await hashText(auditText(entry)))) return false;
  if (!entry.phone) return true;
  const { phone } = JSON.parse(entry.details) as { phone?: string };
  return phone === (await hashText(phoneText(entry.phone)));
}

export type AuditCheck = { ok: true; head: AuditHead } | { ok: false; brokenAt: number };

// Check a log, or the part of it that follows `from`. With `seen`, a head this browser saw
// earlier, the log must also pass through that head. `brokenAt` is the first entry that
// doesn't fit, or the first one missing.
export async function verifyAudit(entries: readonly AuditEntry[], known: { from?: AuditHead; seen?: AuditHead } = {}): Promise<AuditCheck> {
  const { from = NO_HEAD, seen = NO_HEAD } = known;
  let head = from;
  for (const entry of entries) {
    const fits = entry.seq === head.seq + 1 && entry.prevHash === head.hash && (await isWhole(entry));
    if (!fits || (entry.seq === seen.seq && entry.hash !== seen.hash)) return { ok: false, brokenAt: entry.seq };
    head = { seq: entry.seq, hash: entry.hash };
  }
  return head.seq < seen.seq ? { ok: false, brokenAt: head.seq + 1 } : { ok: true, head };
}
