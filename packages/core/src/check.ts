// The verifier's own check of an answer, so it needn't take the server's word that a
// phone proved anything. The dashboard runs this in the browser; the tests run it in
// Node. It checks three things, for an answer the gate accepted or denied alike.
//
// The question: it is one this verifier signed, word for word.
// The proofs, one for each part of the time:
//   - each is from a batch this phone signed, under the key its id is derived from, that
//     covers some of that part's time;
//   - each verifies against the claim the verifier works out for itself: its own question's
//     nonce and side, the part's time, and a zone from the rules the authorizer signed that
//     contains the area it asked about (QueryGuard may answer for a wider one).
// The assurance:
//   - the rating is what the phone's own signed integrity counts give, for the worst batch,
//     with which of them came late;
//   - a step-up or a blamed batch is one this phone signed, as the server describes it,
//     and a blamed batch is rated LOW and within an hour of a proof's time;
//   - for a zone with a site key, the site code is one the site made in that time, from a
//     batch this phone signed;
//   - the outcome, PROVED or DENIED, is the one the gate's rules give for all of that.
// That the proofs' batches were there before the question, and a step-up's after it, is for
// checkLogged() to check, once the server has signed that far of its log (log.ts). What stays
// the server's word is when a batch came: that one was in time, or a site code's while the
// code was new. (That one was late, its log can show to be false.) And what is missing: a
// server could leave out a LOW batch nearby, or say that no site code came.

import type { Groth16Proof } from "snarkjs";
import { publicSignals } from "./circuit.ts";
import { verifyCommitment, type SignedCommitment } from "./commitment.ts";
import { deviceIdFor } from "./device.ts";
import { contains } from "./geo.ts";
import { headcountClaim, isField, verifyHeadcount } from "./headcount.ts";
import { effectiveWindow, partsOf, queryFromJson, verifyQuestion, type Window } from "./protocol.ts";
import { assess, decide, gateFor, taints, worstOf, type BatchRef } from "./integrity.ts";
import { zoneOf, type RegisteredZone } from "./registry.ts";
import { codeHolds, needsCode } from "./siteCode.ts";
import type { Evidence, HeadcountResult, ResultJson } from "./wire.ts";

export type Verdict = { valid: true } | { valid: false; reason: string };
export type VerifyProof = (publicSignals: string[], proof: Groth16Proof) => Promise<boolean>;
export type CheckOptions = {
  verifyProof: VerifyProof;
  ownKey: string; // the public key this verifier signs its questions with
  zones: readonly RegisteredZone[]; // from the edition the answer names, once its signature is checked
};

const refuse = (reason: string): Verdict => ({ valid: false, reason });

export async function checkAnswer(result: ResultJson, { verifyProof, ownKey, zones }: CheckOptions): Promise<Verdict> {
  const { proofs, evidence, answeredZone, assurance } = result;
  if (!proofs?.length || !evidence) return refuse("There's no proof to check.");
  if (!assurance) return refuse("The answer has no assurance rating to check the proof's evidence against.");
  if (!answeredZone) return refuse("The answer doesn't say which zone it is about.");
  try {
    const question = queryFromJson(result);
    if (!(await verifyQuestion(ownKey, question))) return refuse("This question isn't one that your key signed.");
    if (proofs.length !== question.parts) return refuse("The answer doesn't have one proof for each part of the time you asked about.");
    const zone = zoneOf({ zones: [...zones] }, answeredZone);
    if (!zone) return refuse("The zone it is about isn't in the rules the admin signed.");
    if (!contains(zone, question.zone)) return refuse("The zone it is about doesn't contain the area you asked about.");

    const { publicKey } = evidence;
    if ((await deviceIdFor(publicKey)) !== result.deviceId) return refuse("The key behind the proof isn't this phone's.");
    const signed = (c: SignedCommitment) => c.deviceId === result.deviceId && verifyCommitment(publicKey, c);

    const parts: { batch: SignedCommitment; window: Window }[] = [];
    for (const [i, part] of partsOf(question, question.parts).entries()) {
      const { root, proof } = proofs[i];
      const batch = evidence.commitments.find((c) => c.root === root);
      if (!batch) return refuse("The proof isn't from a batch this phone sealed.");
      if (!(await signed(batch))) return refuse("This phone's signature on the batch doesn't match.");
      const window = effectiveWindow(part, batch);
      if (!window) return refuse("The proof claims time outside its batch.");
      const claim = { root, nonce: question.nonce, inside: question.side === "inside", area: zone, window };
      if (!(await verifyProof(publicSignals(claim), proof))) return refuse("The proof doesn't verify.");
      parts.push({ batch, window });
    }

    // The assurance, from what the phone signed.
    const { late = [] } = assurance;
    if (!Array.isArray(late) || !late.every((root) => parts.some((p) => p.batch.root === root))) {
      return refuse("The batch it calls late isn't behind the answer.");
    }
    const rating = worstOf(parts.map(({ batch }) => ({ integrity: batch.integrity, late: late.includes(batch.root) })));
    if (
      assurance.score !== rating.score ||
      assurance.level !== rating.level ||
      JSON.stringify(assurance.findings) !== JSON.stringify(rating.findings) ||
      assurance.gate !== gateFor(rating.level)
    ) {
      return refuse("The rating doesn't match this phone's own signed counts.");
    }
    const describes = async (ref: BatchRef, c: SignedCommitment | null) =>
      !!c && c.root === ref.root && c.tFrom === ref.tFrom && c.tTo === ref.tTo && assess(c.integrity).level === ref.level && signed(c);
    if (assurance.stepUp && !(await describes(assurance.stepUp, evidence.stepUp))) {
      return refuse("The fresh fix behind the step-up isn't a batch this phone signed.");
    }
    const { taintedBy } = assurance;
    if (taintedBy) {
      if (taintedBy.level !== "low" || !(await describes(taintedBy, evidence.taintedBy))) {
        return refuse("The batch blamed for the denial isn't a LOW-rated batch this phone signed.");
      }
      if (!parts.some((p) => taints(taintedBy, p.window))) {
        return refuse("The batch blamed for the denial is more than an hour from the proof's time.");
      }
    }
    if (needsCode(zone, question) !== (assurance.site !== null)) {
      return refuse(assurance.site === null ? "The zone needs a site code, and the answer doesn't mention one." : "The answer was judged by a site code that this zone doesn't use.");
    }
    if (assurance.site === "seen" && !(await codeSeen(evidence.site, zone, question, signed))) {
      return refuse("The site code behind the answer isn't one this phone scanned at the site in that time.");
    }
    const decision = decide(assurance, result.issuedAt);
    if (result.state !== decision) {
      return refuse(
        decision === "denied"
          ? "By this phone's own signed counts, this answer should have been denied."
          : "By this phone's own signed counts, this answer should have been accepted.",
      );
    }
    return { valid: true };
  } catch {
    return refuse("The answer couldn't be checked: part of it is malformed.");
  }
}

// The same for an anonymous headcount: the verifier signed it, and there are as many
// different marks as the server says, each with a proof that verifies for the zone, the time
// and the server's list. What it can't check is the list itself: that every entry on it is a
// real phone's, and that no phone was left out.
export async function checkHeadcount(h: HeadcountResult, { verifyProof, ownKey, zones }: CheckOptions): Promise<Verdict> {
  const { state, count, marks } = h;
  if (state !== "closed" || count === null || !marks) return refuse("There's no number to check.");
  try {
    if (!(await verifyHeadcount(ownKey, h))) return refuse("This headcount isn't one that your key signed.");
    if (!zoneOf({ zones: [...zones] }, h.zone)) return refuse("The zone it is about isn't in the rules the admin signed.");
    const nullifiers = new Set(marks.map((m) => m.nullifier).filter(isField));
    if (marks.length !== count || nullifiers.size !== count) return refuse("There isn't one mark for each phone counted.");
    for (const { nullifier, proof } of marks) {
      const claim = headcountClaim(h, BigInt(h.entriesRoot), BigInt(nullifier));
      if (!(await verifyProof(publicSignals(claim), proof))) return refuse("One of the proofs doesn't verify.");
    }
    return { valid: true };
  } catch {
    return refuse("The headcount couldn't be checked: part of it is malformed.");
  }
}

async function codeSeen(site: Evidence["site"], zone: RegisteredZone, w: Window, signed: (c: SignedCommitment) => Promise<boolean> | boolean): Promise<boolean> {
  return !!site && site.code.root === site.commitment.root && (await signed(site.commitment)) && codeHolds(zone, w, site.code, site.commitment);
}
