// The phone's side of the protocol. Readings, salts and trees stay on the phone; only
// signed roots (with their integrity counts), proofs, declines and refusals are sent out.
//
// The class keeps no storage of its own: the phone web app saves `state` to IndexedDB
// and passes it back in when the page reloads. The proving function is passed in too
// (files in Node, URLs in the browser).
//
// Whether to answer a question at all, and for which zone, is QueryGuard's decision
// (guard.ts), made before anything here is asked for an answer. This class answers for
// the registered zone it is given.
//
// A batch goes through three stages:
//   open readings --closeBatch()--> unsent --accepted(root)--> batches (used to answer)
//                                          \--rejected(root)--> dropped
// Only batches the server accepted are used, because a proof from any other batch
// would be refused.
//
// While the server can't be reached the phone doesn't seal, but keeps the last three quarters
// of an hour or more open: a batch covers an hour at most, and is in time if its last reading
// is new. So a short while out of touch loses nothing.
//
// While the phone stays somewhere, its readings are sealed at one remembered spot
// (places.ts). Readings the owner keeps back (privacy.ts) are sealed like the rest, but
// never used.

import type { Groth16Proof } from "snarkjs";
import { encodePoint, isInside, zoneFor, type Zone } from "./geo.ts";
import { growTree, merkleProof, type Sample } from "./merkle.ts";
import { ENTRIES_DEPTH } from "./params.ts";
import { makeBatch, MAX_BATCH_SECONDS, signCommitment, type Batch, type Reading, type SignedCommitment } from "./commitment.ts";
import { createDeviceKeys, type DeviceKeys } from "./device.ts";
import {
  declineMessage,
  effectiveWindow,
  inboxMessage,
  ownMessage,
  partsOf,
  proofMessage,
  refuseMessage,
  type DeclineResponse,
  type OwnRequest,
  type ProofResponse,
  type Query,
  type RefusalReason,
  type RefuseResponse,
  type RootProof,
  type Span,
  type Window,
} from "./protocol.ts";
import { signConsent, type ConsentAction, type SignedConsent } from "./consent.ts";
import { circuitInput, headcountInput, type CircuitInput, type CircuitName } from "./circuit.ts";
import { randomFieldElement } from "./bytes.ts";
import { entryOf, headcountClaim, memberMessage, memberOf, nullifierFor, type Headcount, type Mark, type SignedHeadcount, type SignedMember } from "./headcount.ts";
import { assess, followRest, gateFor, taints, worstOf, type Assessment, type Gate } from "./integrity.ts";
import { Places, type PlacesState } from "./places.ts";
import type { Refusals, RegisteredZone } from "./registry.ts";
import { codeInWindow, needsCode, type OpenedCode, type SiteCode } from "./siteCode.ts";

export type Prove = (input: CircuitInput, circuit?: CircuitName) => Promise<{ proof: Groth16Proof }>; // the geofence circuit, unless told

// A batch the server accepted, with the number the server gave it (see Query.seq), and
// whether it came late.
export type AcceptedBatch = Batch & { seq?: number; late?: true };

// `last` is the last reading sealed, and `rest` the one the phone had come to rest at by
// then: the next batch's checks start from them. `secret` is what the phone is counted by in
// anonymous headcounts (headcount.ts).
export type ProverState = { open: Reading[]; unsent: Batch[]; batches: AcceptedBatch[]; last?: Reading; rest?: Reading; places?: PlacesState; secret?: bigint };

// What the phone knows about a fix besides where and when. `still`: its motion sensor says
// it hasn't moved since the fix before.
export type FixInfo = { accuracy?: number; simulated?: boolean; still?: boolean };

// How the phone would answer a question, worked out without making a proof: the batch it
// would prove each part from, and what the assurance gate will make of them.
export type Plan = {
  parts: { root: string; window: Window }[]; // each part's window, clipped to its batch's span
  assessment: Assessment; // of the worst of those batches
  gate: Gate;
  taintedBy: Span | null; // another accepted batch, rated LOW, close enough to deny the answer
  site: OpenedCode | "missing" | null; // the code scanned at the site; null if the answer needs none
};

type Pick = { batch: AcceptedBatch; index: number; window: Window; assessment: Assessment; taintedBy: Span | null; gate: Gate };

const rootOf = (batch: Batch) => batch.tree.root.toString();
const drawOf = (batch: Batch) => batch.samples[0].salt; // random, never sent, and the same every time
const byDraw = (a: Batch, b: Batch) => (drawOf(a) < drawOf(b) ? -1 : 1);
const GATE_ORDER: Record<Gate, number> = { proceed: 0, "step-up": 1, deny: 2 };
const STAYS_OPEN = (MAX_BATCH_SECONDS * 3) / 4;

// The server takes no proof from a batch it numbered after the question. Where either
// number is unknown, the batch is tried, and the server has the last word.
const sentAfter = (batch: AcceptedBatch, q: Query) => batch.seq !== undefined && q.seq !== undefined && batch.seq > q.seq;

export class ProverDevice {
  readonly #keys: DeviceKeys;
  readonly #prove: Prove;
  #open: Reading[];
  #unsent: Batch[];
  #batches: AcceptedBatch[];
  #last: Reading | undefined;
  #rest: Reading | undefined;
  readonly #places: Places;
  readonly #secret: bigint;
  readonly #entries = new Map<string, bigint>(); // by root, so each is hashed only once
  #hidden: (s: Sample) => boolean = () => false;

  constructor(keys: DeviceKeys, prove: Prove, saved: Partial<ProverState> = {}) {
    this.#keys = keys;
    this.#prove = prove;
    this.#open = [...(saved.open ?? [])];
    this.#unsent = [...(saved.unsent ?? [])];
    this.#batches = [...(saved.batches ?? [])];
    this.#last = saved.last;
    this.#rest = saved.rest;
    this.#places = new Places(saved.places);
    this.#secret = saved.secret ?? randomFieldElement();
  }

  static async create(prove: Prove): Promise<ProverDevice> {
    return new ProverDevice(await createDeviceKeys(), prove);
  }

  get publicKey(): string {
    return this.#keys.publicKey;
  }

  get deviceId(): string {
    return this.#keys.deviceId;
  }

  // Everything to save. Restore it by passing it to the constructor with the same keys.
  get state(): ProverState {
    const state: ProverState = {
      open: [...this.#open],
      unsent: [...this.#unsent],
      batches: [...this.#batches],
      places: this.#places.state,
      secret: this.#secret,
    };
    if (this.#last) state.last = this.#last;
    if (this.#rest) state.rest = this.#rest;
    return state;
  }

  // Which readings the owner keeps back, whoever asks: their private places and quiet
  // hours. It isn't part of the saved state: set it again after a restore.
  keepBack(hidden: (s: Sample) => boolean): void {
    this.#hidden = hidden;
  }

  // The time of the latest reading, open or sealed.
  get lastTime(): number | undefined {
    const sealed = [...this.#batches, ...this.#unsent].map((b) => b.tTo);
    const times = [...sealed, ...this.#open.map((r) => r.t), ...(this.#last ? [this.#last.t] : [])];
    return times.length ? Math.max(...times) : undefined;
  }

  // One location fix: degrees from the GPS, t in Unix seconds, and what the phone knows
  // about the fix. A reading that isn't later than the last one is ignored (returns
  // false): the server only accepts each batch if it starts after the previous one ended.
  record(lat: number, lon: number, t: number, fix: FixInfo = {}): boolean {
    const last = this.lastTime;
    if (last !== undefined && t <= last) return false;
    const point = encodePoint(lat, lon);
    const at = this.#places.settle(point, t);
    const reading: Reading = { ...point, t };
    if (at.lat !== point.lat || at.lon !== point.lon) reading.at = at;
    if (fix.accuracy !== undefined) reading.accuracy = fix.accuracy;
    if (fix.simulated) reading.simulated = true;
    if (fix.still !== undefined) reading.still = fix.still;
    this.#open.push(reading);
    return true;
  }

  // Before a reading at `t` that would make the open batch longer than the server takes, seal
  // the oldest of them. All of them, if the phone slept or was closed for a while.
  async makeRoom(t: number, options: { clockOff?: boolean } = {}): Promise<void> {
    if (this.#open.length > 0 && t - this.#open[0].t > MAX_BATCH_SECONDS) await this.closeBatch({ ...options, until: t - STAYS_OPEN });
  }

  // Seal the open readings into a batch, or only those up to `until`, with the integrity
  // checks run from the last sealed reading, and return the signed commitment to send.
  // `clockOff` says the phone's clock is off the server's; `code` is a site code it has just
  // scanned. The batch waits in `unsent` until the server's answer is reported back.
  async closeBatch(options: { clockOff?: boolean; code?: SiteCode; until?: number } = {}): Promise<SignedCommitment> {
    const { until = Number.POSITIVE_INFINITY, ...seal } = options;
    const sealing = this.#open.filter((r) => r.t <= until);
    const batch = await makeBatch(sealing, { previous: this.#last, rest: this.#rest, ...seal });
    this.#last = sealing.reduce((a, b) => (b.t > a.t ? b : a));
    this.#rest = followRest(sealing, this.#rest).rest;
    this.#open = this.#open.filter((r) => r.t > until);
    this.#unsent.push(batch);
    return signCommitment(this.#keys, batch);
  }

  // Batches still waiting for the server, oldest first, signed again for a retry.
  pendingCommitments(): Promise<SignedCommitment[]> {
    return Promise.all(this.#unsent.map((batch) => signCommitment(this.#keys, batch)));
  }

  // The server accepted this batch, and numbered it `seq`: from now on it can answer
  // questions numbered after it. `late`: it came late, by the server's clock.
  accepted(root: string, seq?: number, late = false): void {
    const batch = this.#unsent.find((b) => rootOf(b) === root);
    if (!batch) return;
    this.#unsent = this.#unsent.filter((b) => b !== batch);
    this.#batches.push({ ...batch, ...(seq !== undefined && { seq }), ...(late && { late }) });
  }

  // The server refused this batch: its readings can never be used, so drop them.
  rejected(root: string): void {
    this.#unsent = this.#unsent.filter((b) => rootOf(b) !== root);
  }

  // The server has lost this batch, so it can't answer anything any more.
  forget(root: string): void {
    this.#batches = this.#batches.filter((b) => rootOf(b) !== root);
  }

  // Forget accepted batches that ended before `t`. Returns how many were dropped.
  forgetBefore(t: number): number {
    const before = this.#batches.length;
    this.#batches = this.#batches.filter((b) => b.tTo >= t);
    return before - this.#batches.length;
  }

  // The best accepted batch to prove one part of a question from: one with a reading on
  // the right side of the zone's edge at the right time that the owner doesn't keep back.
  // Best is the one the gate treats best, then the higher score. A proof shows which batch
  // it came from, so equals are ranked by a secret draw: taking the earliest, say, would
  // tell the verifier when the phone arrived. The fresh batch behind a step-up is never
  // a candidate, nor is any other the server numbered after the question.
  #pick(query: Query, part: Window, zone: Zone, stepUp?: string): Pick | undefined {
    const found: Pick[] = [];
    for (const batch of this.#batches) {
      if (rootOf(batch) === stepUp || sentAfter(batch, query)) continue;
      const window = effectiveWindow(part, batch);
      if (!window) continue;
      const fits = (s: Sample) => s.t >= BigInt(window.tStart) && s.t <= BigInt(window.tEnd) && isInside(s, zone) === (query.side === "inside");
      const index = batch.samples.findIndex((s) => fits(s) && !this.#hidden(s));
      if (index < 0) continue;
      const assessment = assess(batch.integrity, batch.late);
      const low = this.#batches.find((b) => b !== batch && assess(b.integrity).level === "low" && taints(b, window));
      const taintedBy = low ? { tFrom: low.tFrom, tTo: low.tTo } : null;
      found.push({ batch, index, window, assessment, taintedBy, gate: taintedBy ? "deny" : gateFor(assessment.level) });
    }
    return found.sort(
      (a, b) => GATE_ORDER[a.gate] - GATE_ORDER[b.gate] || b.assessment.score - a.assessment.score || byDraw(a.batch, b.batch),
    )[0];
  }

  // A code scanned at the zone's site, sealed in a batch the server had before the question,
  // from the time asked about. Its half minute shows, so it too is chosen by secret draw.
  #codeFor(query: Query, zone: RegisteredZone): OpenedCode | undefined {
    const [batch] = this.#batches
      .filter((b) => b.code?.zoneId === zone.zoneId && codeInWindow(b.code.slot, query) && !sentAfter(b, query) && !b.samples.some(this.#hidden))
      .sort(byDraw);
    return batch?.code && { root: rootOf(batch), slot: batch.code.slot, code: batch.code.code, salt: batch.code.salt };
  }

  // One pick for each part of the question, and the plan they make; nothing if any part
  // has none.
  #work(query: Query, zone: RegisteredZone, stepUp?: string): { picks: Pick[]; plan: Plan } | undefined {
    const area = zoneFor(zone);
    const picks: Pick[] = [];
    for (const part of partsOf(query, query.parts)) {
      const pick = this.#pick(query, part, area, stepUp);
      if (!pick) return undefined;
      picks.push(pick);
    }
    const assessment = worstOf(picks.map((p) => p.batch));
    const taintedBy = picks.find((p) => p.taintedBy)?.taintedBy ?? null;
    const plan: Plan = {
      parts: picks.map(({ batch, window }) => ({ root: rootOf(batch), window })),
      assessment,
      gate: taintedBy ? "deny" : gateFor(assessment.level),
      taintedBy,
      site: needsCode(zone, query) ? (this.#codeFor(query, zone) ?? "missing") : null,
    };
    return { picks, plan };
  }

  // Whether respond() would send a proof, worked out without making one.
  canProve(query: Query, zone: RegisteredZone): boolean {
    return this.#work(query, zone) !== undefined;
  }

  // How respond() would answer, and what the gate will make of it; undefined if it
  // would decline. With "step-up", the phone should seal a fresh fix first and pass its
  // root to respond(), and here to see the plan with it.
  plan(query: Query, zone: RegisteredZone, options: { stepUp?: string } = {}): Plan | undefined {
    return this.#work(query, zone, options.stepUp)?.plan;
  }

  // Whether the phone would answer, but only from readings its owner keeps back. For the
  // owner's eyes: whoever asked gets the same "no proof" as from a phone that wasn't there.
  keptBack(query: Query, zone: RegisteredZone): boolean {
    if (this.#work(query, zone)) return false;
    const hidden = this.#hidden;
    this.#hidden = () => false;
    try {
      return this.#work(query, zone) !== undefined;
    } finally {
      this.#hidden = hidden;
    }
  }

  // Prove, from the best accepted batches that allow it, that the phone was in `zone` (or
  // outside it) in each part of the question's window; otherwise decline. `zone` is the
  // registered zone QueryGuard ruled on. `stepUp` names the fresh batch that backs a step-up.
  async respond(query: Query, zone: RegisteredZone, options: { stepUp?: string } = {}): Promise<ProofResponse | DeclineResponse> {
    const work = this.#work(query, zone, options.stepUp);
    if (!work) return this.decline(query.queryId);
    const proofs: RootProof[] = [];
    for (const { batch, index, window } of work.picks) {
      const claim = { root: batch.tree.root, nonce: query.nonce, inside: query.side === "inside", area: zone, window };
      const { proof } = await this.#prove(circuitInput(claim, batch.samples[index], merkleProof(batch.tree, index)));
      proofs.push({ root: rootOf(batch), proof });
    }
    const answer: Omit<ProofResponse, "signature"> = { kind: "proof", queryId: query.queryId, zoneId: zone.zoneId, proofs };
    if (options.stepUp !== undefined) answer.stepUp = options.stepUp;
    const { site } = work.plan;
    if (site !== null && site !== "missing") answer.site = site;
    return { ...answer, signature: await this.#keys.sign(proofMessage(answer)) };
  }

  // Also used when the person refuses a question themselves.
  async decline(queryId: string): Promise<DeclineResponse> {
    return { kind: "decline", queryId, signature: await this.#keys.sign(declineMessage(queryId)) };
  }

  // QueryGuard's refusal of a question, with its reason. Where the policy wants refusals
  // to look alike, it is an ordinary decline.
  async refuse(queryId: string, reason: RefusalReason, refusals: Refusals): Promise<RefuseResponse | DeclineResponse> {
    if (refusals === "uniform") return this.decline(queryId);
    return { kind: "refuse", queryId, reason, signature: await this.#keys.sign(refuseMessage(queryId, reason)) };
  }

  // ---- anonymous headcounts (headcount.ts) ----

  // The number that stands for this phone in headcounts: a hash of a secret that stays here.
  get member(): bigint {
    return memberOf(this.#secret);
  }

  // Let this phone be counted, by giving the server its number, or stop it.
  async beCounted(on: boolean, time: number): Promise<SignedMember> {
    const m = { deviceId: this.deviceId, member: on ? `${this.member}` : null, time };
    return { ...m, signature: await this.#keys.sign(memberMessage(m)) };
  }

  // A batch of this phone as the server lists it in a headcount.
  entryFor(root: string): bigint {
    const entry = this.#entries.get(root) ?? entryOf(this.member, BigInt(root));
    this.#entries.set(root, entry);
    return entry;
  }

  // Every accepted batch as it would be listed.
  ownEntries(): Set<bigint> {
    return new Set(this.#batches.map((batch) => this.entryFor(rootOf(batch))));
  }

  // The accepted batches that show the phone was there: each with a reading in the zone, in
  // the time asked about, that the owner doesn't keep back.
  #there(h: Headcount): { batch: Batch; index: number }[] {
    const zone = zoneFor(h.zone);
    const fits = (s: Sample) => s.t >= BigInt(h.tStart) && s.t <= BigInt(h.tEnd) && isInside(s, zone) && !this.#hidden(s);
    return this.#batches.map((batch) => ({ batch, index: batch.samples.findIndex(fits) })).filter(({ index }) => index >= 0);
  }

  canBeCounted(h: Headcount): boolean {
    return this.#there(h).length > 0;
  }

  // This phone's mark in a headcount, proved from one of its batches among `entries`, the
  // server's list. Nothing if it wasn't there, or the list has none of those batches.
  async mark(h: SignedHeadcount, entries: readonly bigint[]): Promise<Mark | undefined> {
    for (const { batch, index } of this.#there(h)) {
      const place = entries.indexOf(this.entryFor(rootOf(batch)));
      if (place < 0) continue;
      const list = await growTree(entries, ENTRIES_DEPTH);
      const nullifier = nullifierFor(this.#secret, h.headcountId);
      const claim = headcountClaim(h, list.root, nullifier);
      const input = headcountInput(claim, this.#secret, batch.samples[index], merkleProof(batch.tree, index), merkleProof(list, place));
      return { nullifier: `${nullifier}`, proof: (await this.#prove(input, "headcount")).proof };
    }
    return undefined;
  }

  // Let a verifier ask about this phone, or stop it. `time` is now, in Unix seconds.
  consent(verifierId: string, action: ConsentAction, time: number, invite?: string): Promise<SignedConsent> {
    return signConsent(this.#keys, verifierId, action, time, invite);
  }

  // The signature that lets this phone, and only it, read its inbox at `time`.
  inboxSignature(time: number): Promise<string> {
    return this.#keys.sign(inboxMessage(this.deviceId, time));
  }

  // The same for what else it may ask the server about itself.
  signed(what: OwnRequest, time: number): Promise<string> {
    return this.#keys.sign(ownMessage(what, this.deviceId, time));
  }
}
