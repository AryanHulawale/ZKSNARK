// An answer as programs get it. The server's word for how a question ended is only where this
// starts: "proved" and "denied" stand here once the proofs, the signatures and the rules
// behind them have been checked, and otherwise it is "invalid".

import type { HeadcountResult, ResultJson } from "../../core/src/wire.ts";
import { fingerprint } from "../../core/src/device.ts";
import { sameShape } from "../../core/src/geo.ts";
import { checkHeadcount } from "../../core/src/check.ts";
import type { Finding, Level } from "../../core/src/integrity.ts";
import { effectiveWindow, partsOf, type RefusalReason, type Side } from "../../core/src/protocol.ts";
import { checkReceipt as check, readReceipt, receiptFor, type Receipt } from "../../core/src/receipt.ts";
import { credentialFor, verifyRegistry, zoneOf, type RegisteredZone } from "../../core/src/registry.ts";
import type { EditionJson } from "../../core/src/wire.ts";
import { whyDenied } from "../../../apps/web/src/shared/answerText.ts";
import { LEVEL, REFUSED, sentence } from "../../../apps/web/src/shared/format.ts";
import { QueryGuardError } from "./problems.ts";
import { verifierOf } from "./proofs.ts";

export type State =
  | "waiting" // no answer yet
  | "proved" // it was there (or, asked so, it was elsewhere), and the proofs hold
  | "wider" // proved only for `zone`, a wider one than was asked about
  | "denied" // the proofs hold, but the readings behind them aren't good enough
  | "refused" // QueryGuard on the phone didn't let the question through
  | "no-proof" // no proof came. Nobody can tell whether it wasn't there or didn't answer
  | "invalid"; // the server sent something that doesn't hold

export type Zone = { id: string; name: string };
export type Period = { from: Date; to: Date };
export type Rating = { level: Level; score: number; findings: Finding[] };

export type Answer = Period & {
  id: string;
  phone: string;
  state: State;
  reason: string | null; // a sentence, where there is more to say than the state does
  refusal: RefusalReason | null;
  zone: Zone | null; // the one in the rules that the answer is about
  side: Side;
  parts: number;
  purpose: string;
  seen: Period[]; // when the proofs show it, for each part of the time
  askedAt: Date;
  answeredAt: Date | null;
  until: Date; // when the phone's time to answer ends, or ended
  rating: Rating | null;
};

export const date = (seconds: number) => new Date(seconds * 1000);
const period = ({ tStart, tEnd }: { tStart: number; tEnd: number }): Period => ({ from: date(tStart), to: date(tEnd) });

// Whose rules count: those of the admin with this key's fingerprint, or, without one, of
// whoever the server says is the admin.
export type Admin = string | undefined;

export function adminFrom(text: string | undefined): Admin {
  if (text === undefined) return undefined;
  const digits = text.replace(/[\s:-]/g, "").toUpperCase();
  if (!/^[0-9A-F]{20}$/.test(digits)) throw new QueryGuardError("bad-options", "`admin` must be the fingerprint of the admin's key: 20 letters and digits, as the admin console shows it.");
  return digits.match(/.{4}/g)!.join(" ");
}

export const isAdmin = async (admin: Admin, authorizer: string) => admin === undefined || (await fingerprint(authorizer)) === admin;

// What the server says about a question, once checked. `edition` is the rules it was judged
// by, and is only needed for one that was proved or denied.
export async function readAnswer(result: ResultJson, { id, verifierId, admin, zones, edition }: { id: string; verifierId: string; admin: Admin; zones: RegisteredZone[]; edition?: EditionJson }): Promise<Answer> {
  const named = (list: RegisteredZone[], zone: ResultJson["zone"] | null): Zone | null => {
    const found = zone && zoneOf({ zones: list }, zone);
    return found ? { id: found.zoneId, name: found.name } : null;
  };
  const answer: Answer = {
    id,
    phone: result.deviceId,
    state: "invalid",
    reason: null,
    refusal: null,
    zone: named(zones, result.zone),
    side: result.side,
    parts: result.parts,
    purpose: result.purpose,
    ...period(result),
    seen: [],
    askedAt: date(result.issuedAt),
    answeredAt: result.answeredAt === null ? null : date(result.answeredAt),
    until: date(result.expiresAt),
    rating: null,
  };
  const invalid = (reason: string): Answer => ({ ...answer, reason });
  if (result.queryId !== id || result.verifierId !== verifierId) return invalid("The server sent the answer to another question.");

  const { state, refusal } = result;
  if (state === "waiting" || state === "no-proof") return { ...answer, state };
  if (state === "refused") return { ...answer, state, refusal, reason: refusal && REFUSED[refusal] ? sentence(REFUSED[refusal]) : null };
  if (state !== "proved" && state !== "denied") return invalid("The server says something about it that this program doesn't understand.");
  if (!edition) return invalid("The server doesn't have the rules it was judged by.");
  if (!(await isAdmin(admin, edition.authorizer))) return invalid("The rules it was judged by were signed by another admin than the one this program was told of.");
  const verdict = await check(receiptFor(result, edition, 0), verifierOf("geofence"));
  if (!verdict.valid) return invalid(verdict.reason);

  const { level, score, findings } = result.assurance!;
  const checked: Answer = { ...answer, state, zone: named(edition.registry.zones, result.answeredZone), seen: seenIn(result), rating: { level, score, findings } };
  if (state === "denied") return { ...checked, reason: sentence(whyDenied(result.assurance!, result.issuedAt)) };
  if (!sameShape(result.answeredZone!, result.zone)) return { ...checked, state: "wider", reason: "It proved only that it was in a wider zone than the one asked about." };
  return checked;
}

// When the proofs show it: a batch may cover less than the time that was asked about.
function seenIn(result: ResultJson): Period[] {
  const batches = new Map(result.evidence!.commitments.map((c) => [c.root, c]));
  return partsOf(result, result.parts).map((part, i) => period(effectiveWindow(part, batches.get(result.proofs![i].root)!)!));
}

// ---------------- receipts ----------------

export type { Receipt } from "../../core/src/receipt.ts";
export type CheckedReceipt =
  | { holds: true; answer: Answer; askedBy: { id: string; name: string; organisation: string }; admin: string; onRecord: Date | null }
  | { holds: false; reason: string };

// Whether the answer in a receipt holds, whoever passed it on. `admin` in the result is whose
// rules it was judged by: compare it with what the admin says, or name it here.
export async function checkReceipt(receipt: string | Receipt, options: { admin?: string } = {}): Promise<CheckedReceipt> {
  const read = readReceipt(typeof receipt === "string" ? receipt : JSON.stringify(receipt));
  if (!read) throw new QueryGuardError("not-a-receipt", "That isn't a QueryGuard receipt.");
  const { result, edition } = read;
  const verdict = await check(read, verifierOf("geofence"));
  if (!verdict.valid) return { holds: false, reason: verdict.reason };
  if (!(await isAdmin(adminFrom(options.admin), verdict.authorizer))) return { holds: false, reason: "The rules in it were signed by another admin than the one you named." };
  const { verifierId, name, organisation } = verdict.verifier;
  const answer = await readAnswer(result, { id: result.queryId, verifierId, admin: undefined, zones: edition.registry.zones, edition });
  return { holds: true, answer, askedBy: { id: verifierId, name, organisation }, admin: await fingerprint(verdict.authorizer), onRecord: verdict.head && date(verdict.head.time) };
}

// ---------------- headcounts ----------------

export type Headcount = Period & {
  id: string;
  state: "open" | "closed" | "invalid";
  reason: string | null;
  zone: Zone | null;
  count: number | null; // at least so many; null while it is open, and if there were too few to say
  phones: number; // how many could have been counted
  until: Date;
};

export async function readHeadcount(h: HeadcountResult, { id, verifierId, admin, edition }: { id: string; verifierId: string; admin: Admin; edition?: EditionJson }): Promise<Headcount> {
  const zone = edition && zoneOf(edition.registry, h.zone);
  const counted: Headcount = { id, state: h.state, reason: null, zone: zone ? { id: zone.zoneId, name: zone.name } : null, ...period(h), count: null, phones: h.phones, until: date(h.closesAt) };
  const invalid = (reason: string): Headcount => ({ ...counted, state: "invalid", reason });
  if (h.headcountId !== id || h.verifierId !== verifierId) return invalid("The server sent another headcount.");
  if (h.state === "open") return counted;
  if (h.count === null) return { ...counted, reason: "Too few were counted to say how many without giving somebody away." };
  if (!edition || !(await verifyRegistry(edition.authorizer, edition.registry))) return invalid("The rules it was asked under aren't signed as they should be.");
  if (!(await isAdmin(admin, edition.authorizer))) return invalid("The rules it was asked under were signed by another admin than the one this program was told of.");
  const credential = credentialFor(edition.registry, verifierId, h.issuedAt);
  if (!credential) return invalid("The rules don't list this account at the time it asked.");
  const verdict = await checkHeadcount(h, { verifyProof: verifierOf("headcount"), ownKey: credential.publicKey, zones: edition.registry.zones });
  return verdict.valid ? { ...counted, count: h.count } : invalid(verdict.reason);
}

export const ratingText = ({ level, score }: Rating) => `${LEVEL[level]} ${score}`;
