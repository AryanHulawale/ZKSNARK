// Receipts (phase 6): an answer as a file, with everything it takes to check it later, on
// any computer and without the server that passed it on: the question with the verifier's
// signature, the proofs, what the phone signed, and the edition of the rules it was judged
// by with the authorizer's signature. It can also hold what the server's audit log says
// about the answer (log.ts), which shows that the phone's batches were on record before the
// question was asked.
//
// A receipt convinces anybody who trusts the authorizer's key. That is its use in an audit
// or a dispute, and the reason to keep it as carefully as any other record about a person.

import { checkAnswer, type VerifyProof } from "./check.ts";
import { checkLogged, type LoggedJson, type SignedHead } from "./log.ts";
import { queryFromJson, verifyQuestion } from "./protocol.ts";
import { credentialFor, verifyRegistry, zoneOf, type Credential, type RegisteredZone } from "./registry.ts";
import type { EditionJson, ResultJson } from "./wire.ts";

const FORMAT = "queryguard/receipt/v1";

export type Receipt = { format: typeof FORMAT; made: number; result: ResultJson; edition: EditionJson; log?: LoggedJson };

// Whose rules, who asked, and about where; and the signed head of the log it was checked
// against, or null if the receipt has nothing from the log.
export type ReceiptVerdict =
  | { valid: true; authorizer: string; verifier: Credential; zone: RegisteredZone; head: SignedHead | null }
  | { valid: false; reason: string };

export function receiptFor(result: ResultJson, edition: EditionJson, now: number, log?: LoggedJson): Receipt {
  return { format: FORMAT, made: now, result, edition, ...(log && { log }) };
}

// The receipt in a file, or undefined if it isn't one. Whether it holds is for checkReceipt().
export function readReceipt(text: string): Receipt | undefined {
  try {
    const r = JSON.parse(text) as Partial<Receipt> | null;
    const whole = r?.format === FORMAT && typeof r.made === "number" && typeof r.result === "object" && r.result && typeof r.edition === "object" && r.edition;
    return whole ? (r as Receipt) : undefined;
  } catch {
    return undefined;
  }
}

const refuse = (reason: string): ReceiptVerdict => ({ valid: false, reason });

export async function checkReceipt({ result, edition, log }: Receipt, verifyProof: VerifyProof): Promise<ReceiptVerdict> {
  const { authorizer, registry } = edition;
  try {
    if (!(await verifyRegistry(authorizer, registry))) return refuse("The admin's signature on the rules doesn't match.");
    if (result.edition !== registry.version) return refuse("It holds another edition of the rules than the one the answer was judged by.");
    const verifier = credentialFor(registry, result.verifierId, result.issuedAt);
    if (!verifier) return refuse("The list of approved verifiers in the rules doesn't list the verifier at the time it asked.");
    if (!verifier.purposes.includes(result.purpose)) return refuse("The rules don't let the verifier ask for that purpose.");
    if (!(await verifyQuestion(verifier.publicKey, queryFromJson(result)))) return refuse("The verifier's signature on the question doesn't match.");
    const verdict = await checkAnswer(result, { verifyProof, ownKey: verifier.publicKey, zones: registry.zones });
    if (!verdict.valid) return verdict;
    const onRecord = log && (await checkLogged(result, log, registry.logKey));
    if (onRecord && !onRecord.valid) return onRecord;
    return { valid: true, authorizer, verifier, zone: zoneOf(registry, result.answeredZone!)!, head: onRecord?.head ?? null };
  } catch {
    return refuse("It couldn't be checked: part of it is malformed.");
  }
}
