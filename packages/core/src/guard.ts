// QueryGuard (phase 5): the phone's own rules about which questions it answers, applied
// before the prover sees one.
//
// For each question it checks, in order:
//   - the verifier: approved in the authorizer's signed registry, not expired, and the
//     one whose key signed this exact question for this phone;
//   - the owner: they let this verifier ask. This is the phone's own record of that, so
//     nobody can add to it from outside;
//   - the time: the question hasn't expired, and hasn't been answered already;
//   - the purpose: one the authorizer approved this verifier for;
//   - the budget: how many questions the verifier's organisation has asked this phone in
//     the last 24 hours;
//   - the zone: registered, or else inside a registered one;
//   - the overlap: whether the answer, put together with any of the organisation's earlier
//     ones, could place the phone in less than the policy's narrowest area (overlap.ts);
//   - the same for what all organisations have been told together, against a limit of its
//     own, in case they share their answers.
// It rules ALLOW, COARSEN (answer for the smallest registered zone around the question
// that passes), DENY or, for the last check, WITHHOLD. STEP-UP is the assurance gate's
// (integrity.ts): it is about how far the evidence can be trusted, not about who is asking.
//
// A question that fails the first four checks is ignored: nothing is sent, because
// nobody entitled to an answer asked for one. A refusal by the next three depends only on
// the public registry and on the organisation's own questions and answers, so it tells
// the organisation nothing it couldn't have worked out itself.
//
// The last check is different: failing it says something about other organisations'
// questions. So nothing shows that it failed. The verifier gets an ordinary "no proof", as
// if the phone hadn't been there, the zone is never widened because of it, and only the
// phone's owner sees why. No check looks at the true answer first, as that would tell too.
//
// The limits hold as long as this record does: someone who wipes the phone, or changes
// its app, gives themselves away, and nobody else can.

import { bareShape, sameShape } from "./geo.ts";
import { FEWEST_PHONES, openFits, verifyHeadcount, windowFits, type SignedHeadcount } from "./headcount.ts";
import { closestPlacing, narrowestAfter, type Told } from "./overlap.ts";
import { verifyQuestion, type Query, type RefusalReason } from "./protocol.ts";
import {
  BUDGET_SECONDS,
  credentialFor,
  usageOf,
  verifyRegistry,
  zoneOf,
  zonesCovering,
  type Policy,
  type RegisteredZone,
  type SignedRegistry,
  type Usage,
} from "./registry.ts";

export type Answerable =
  | { action: "allow"; organisation: string; zone: RegisteredZone }
  // "unregistered": the circle asked about isn't a registered zone; "too-narrow": it, or
  // the smallest zone around it, would narrow the phone down too far.
  | { action: "coarsen"; organisation: string; zone: RegisteredZone; because: "unregistered" | "too-narrow" };
export type Denial = { action: "deny"; organisation: string; reason: RefusalReason };
// The answer about `zone` is kept back, and "no proof" is sent, whatever the truth.
export type Withheld = { action: "withhold"; organisation: string; zone: RegisteredZone };
export type IgnoreReason = "no-rules" | "not-approved" | "bad-signature" | "not-allowed" | "stale" | "repeated" | "wrong-purpose";
export type Decision = Answerable | Denial | Withheld;
export type Ruling = Decision | { action: "ignore"; reason: IgnoreReason };

// Whether to be counted in an anonymous headcount. One that breaks a rule is just ignored:
// saying so would tell the verifier something about this phone.
export type HeadcountIgnored = IgnoreReason | "no-zone" | "bad-window" | "too-few-phones" | "over-budget";
export type HeadcountRuling =
  | { action: "count"; organisation: string; zone: RegisteredZone }
  | { action: "ignore"; reason: HeadcountIgnored };

export type OwnersChoice = { granted: boolean; time: number };

// A question the phone has dealt with. `done`: the server has taken the answer.
export type Handled = { queryId: string; organisation: string; time: number; ruling: Decision; done: boolean };

// A headcount the phone has dealt with. `time` is when it was asked: the server counts from
// then too, so both reach the daily limit together.
export type Counted = { headcountId: string; organisation: string; time: number; done: boolean };

export type GuardState = {
  authorizer?: string; // the public key of the authorizer this phone trusts
  registry?: SignedRegistry; // the latest edition it has checked
  consents: Record<string, OwnersChoice>; // by verifier id
  handled: Handled[]; // the last 24 hours, for the budget
  counted: Counted[]; // the same for headcounts
  // Every answer that left the phone, by organisation and zone, kept for good. `withheld`
  // ones are answers kept back: their "no" is what the organisation read, not the truth.
  told: (Told & { organisation: string; withheld?: true })[];
};

export const MAX_QUESTION_SECONDS = 600; // no question may stay open longer
const MAX_CLOCK_SKEW = 300; // s: how far a verifier's clock may run ahead of the phone's

// The narrowest areas in m²: for one organisation's answers, and for everybody's together.
// The 1% is for the rounding in measuring areas.
const areaWithin = (metres: number) => Math.PI * metres ** 2 * 0.99;
export const narrowestArea = (policy: Policy) => areaWithin(policy.narrowestMetres);
export const pooledArea = (policy: Policy) => areaWithin(policy.pooledMetres);

// Two zones that cross so that a thin piece is left over. Whoever was told about one is
// refused the other, as a yes or a no to it could place the phone in that piece. `forOthers`:
// it is thin enough to stand in the way of other organisations too, and those only read "no
// proof", even about somebody who was there. So this is for the admin to see beforehand.
export type Crossing = { a: RegisteredZone; b: RegisteredZone; forOthers: boolean };

export function crossings(zones: readonly RegisteredZone[], policy: Policy): Crossing[] {
  const found: Crossing[] = [];
  zones.forEach((a, i) => {
    for (const b of zones.slice(i + 1)) {
      const thinnest = Math.min(narrowestAfter(b, [{ zone: a, yes: true, no: false }]), narrowestAfter(a, [{ zone: b, yes: true, no: false }]));
      if (thinnest < narrowestArea(policy)) found.push({ a, b, forOthers: thinnest < pooledArea(policy) });
    }
  });
  return found;
}

export class QueryGuard {
  readonly #deviceId: string;
  #state: GuardState;

  // Restore a saved guard by passing its `state` back in.
  constructor(deviceId: string, saved: Partial<GuardState> = {}) {
    this.#deviceId = deviceId;
    const { consents, handled = [], counted = [], told = [] } = saved;
    this.#state = { ...saved, consents: { ...consents }, handled: [...handled], counted: [...counted], told: [...told] };
  }

  get state(): GuardState {
    return this.#state;
  }

  get authorizer(): string | undefined {
    return this.#state.authorizer;
  }

  get registry(): SignedRegistry | undefined {
    return this.#state.registry;
  }

  get consents(): Record<string, OwnersChoice> {
    return this.#state.consents;
  }

  // ---------------- the authorizer and its registry ----------------

  // Consider an edition of the registry the server passes on. The phone trusts the first
  // authorizer it meets and keeps to it: another one's edition is not adopted until the
  // owner accepts that authorizer. Whatever isn't adopted, the current rules stay in force.
  async learn(authorizer: string, offered: SignedRegistry): Promise<"adopted" | "unchanged" | "older" | "other-authorizer" | "invalid"> {
    const { authorizer: trusted, registry: current } = this.#state;
    if (trusted !== undefined && trusted !== authorizer) return "other-authorizer";
    if (!(await verifyRegistry(authorizer, offered))) return "invalid";
    if (current) {
      if (offered.version === current.version && offered.signature === current.signature) return "unchanged";
      if (offered.version <= current.version) return "older";
    }
    this.#state = { ...this.#state, authorizer, registry: offered };
    return "adopted";
  }

  // The owner accepts another authorizer. The old one's rules go, and so do the owner's
  // permissions: they were for the verifiers the old one vouched for, and the new one may
  // use the same names for others. The budget and what each organisation was told stay.
  trust(authorizer: string): void {
    if (authorizer === this.#state.authorizer) return;
    this.#state = { ...this.#state, authorizer, registry: undefined, consents: {} };
  }

  // The owner lets a verifier ask, or stops it.
  consent(verifierId: string, granted: boolean, time: number): void {
    this.#state = { ...this.#state, consents: { ...this.#state.consents, [verifierId]: { granted, time } } };
  }

  // ---------------- questions ----------------

  // What to do with a question. Changes nothing: record() does, once an answer is ready.
  async rule(query: Query, now: number): Promise<Ruling> {
    const { registry, consents, handled } = this.#state;
    if (!registry) return ignore("no-rules");
    const credential = credentialFor(registry, query.verifierId, now);
    if (!credential) return ignore("not-approved");
    if (query.deviceId !== this.#deviceId || !(await verifyQuestion(credential.publicKey, query))) return ignore("bad-signature");
    if (!consents[query.verifierId]?.granted) return ignore("not-allowed");
    const lifetime = query.expiresAt - query.issuedAt;
    if (now > query.expiresAt || query.issuedAt > now + MAX_CLOCK_SKEW || lifetime > MAX_QUESTION_SECONDS) return ignore("stale");
    const before = handled.find((h) => h.queryId === query.queryId);
    if (before) return before.done ? ignore("repeated") : before.ruling; // its answer may not have got through
    if (!credential.purposes.includes(query.purpose)) return ignore("wrong-purpose");

    const { organisation } = credential;
    const deny = (reason: RefusalReason): Denial => ({ action: "deny", organisation, reason });
    const { used, budget } = this.usage(organisation, now);
    if (used >= budget) return deny("over-budget");
    const around = zonesCovering(registry, query.zone);
    if (around.length === 0) return deny("no-zone");
    const told = this.#toldTo(organisation);
    const zone = around.find((z) => narrowestAfter(z, told) >= narrowestArea(registry.policy));
    if (!zone) return deny("too-narrow");
    if (narrowestAfter(zone, this.#toldToAll()) < pooledArea(registry.policy)) return { action: "withhold", organisation, zone };
    if (sameShape(zone, query.zone)) return { action: "allow", organisation, zone };
    return { action: "coarsen", organisation, zone, because: zone === around[0] ? "unregistered" : "too-narrow" };
  }

  // Write down a question dealt with, before its answer is sent: from then on the phone
  // counts the answer as known, whether or not it arrives. `said` is what the verifier
  // learns: yes for a proof, no for any answer without one, nothing for a refusal. A yes to
  // "was it outside?" is a no about the zone, and the other way round.
  record(query: Query, ruling: Decision, now: number, said?: "yes" | "no"): void {
    const { queryId } = query;
    const { organisation } = ruling;
    const recent = this.#state.handled.filter((h) => h.time > now - BUDGET_SECONDS);
    const handled = recent.some((h) => h.queryId === queryId) ? recent : [...recent, { queryId, organisation, time: now, ruling, done: false }];
    let told = this.#state.told;
    if (ruling.action !== "deny" && said) {
      const zone = bareShape(ruling.zone);
      const kept = ruling.action === "withhold" ? { withheld: true as const } : {};
      const same = (t: GuardState["told"][number]) => t.organisation === organisation && t.withheld === kept.withheld && sameShape(t.zone, zone);
      const before = told.find(same) ?? { organisation, zone, yes: false, no: false, ...kept };
      const about = query.side === "inside" ? said : said === "yes" ? "no" : "yes";
      told = [...told.filter((t) => !same(t)), { ...before, [about]: true }];
    }
    this.#state = { ...this.#state, handled, told };
  }

  // The server took the answer, or closed the question for good: never answer it again. The
  // same goes for a headcount.
  done(id: string): void {
    const handled = this.#state.handled.map((h) => (h.queryId === id ? { ...h, done: true } : h));
    const counted = this.#state.counted.map((c) => (c.headcountId === id ? { ...c, done: true } : c));
    this.#state = { ...this.#state, handled, counted };
  }

  // ---------------- anonymous headcounts ----------------

  // Whether this phone may be counted. `phones` is how many the server says could be. A
  // headcount says nothing about this phone, so it uses up none of its questions, and the
  // limit on what answers may tell together doesn't apply. It has the same daily limit, so
  // that comparing many headcounts doesn't tell who came and went.
  async ruleHeadcount(h: SignedHeadcount, phones: number, now: number): Promise<HeadcountRuling> {
    const { registry, consents, counted } = this.#state;
    const no = (reason: HeadcountIgnored): HeadcountRuling => ({ action: "ignore", reason });
    if (!registry) return no("no-rules");
    const credential = credentialFor(registry, h.verifierId, now);
    if (!credential) return no("not-approved");
    if (!(await verifyHeadcount(credential.publicKey, h))) return no("bad-signature");
    if (!consents[h.verifierId]?.granted) return no("not-allowed");
    if (now > h.closesAt || h.issuedAt > now + MAX_CLOCK_SKEW || !openFits(h)) return no("stale");
    if (!windowFits(h)) return no("bad-window");
    if (!credential.purposes.includes(h.purpose)) return no("wrong-purpose");
    const zone = zoneOf(registry, h.zone);
    if (!zone) return no("no-zone");
    if (phones < FEWEST_PHONES) return no("too-few-phones");
    const { organisation } = credential;
    const before = counted.find((c) => c.headcountId === h.headcountId);
    if (before?.done) return no("repeated");
    const times = counted.filter((c) => c.organisation === organisation && c !== before).map((c) => c.time);
    if (usageOf(times, registry.policy.budget, now).used >= registry.policy.budget) return no("over-budget");
    return { action: "count", organisation, zone };
  }

  // Write down a headcount, before anything is sent.
  recordHeadcount({ headcountId, issuedAt }: SignedHeadcount, organisation: string, now: number): void {
    const others = this.#state.counted.filter((c) => c.time > now - BUDGET_SECONDS && c.headcountId !== headcountId);
    this.#state = { ...this.#state, counted: [...others, { headcountId, organisation, time: issuedAt, done: false }] };
  }

  // ---------------- what each organisation has used and learned ----------------

  // Questions refused for the budget don't count, so asking again doesn't push back the
  // time it frees up.
  usage(organisation: string, now: number): Usage {
    const counted = this.#state.handled.filter(
      (h) => h.organisation === organisation && !(h.ruling.action === "deny" && h.ruling.reason === "over-budget"),
    );
    return usageOf(counted.map((h) => h.time), this.#state.registry?.policy.budget ?? 0, now);
  }

  // The smallest area, in m², its answers can place this phone in; Infinity if none can.
  placing(organisation: string): number {
    return closestPlacing(this.#toldTo(organisation));
  }

  // The same for everybody's answers put together.
  placingByAll(): number {
    return closestPlacing(this.#toldToAll());
  }

  // What an organisation knows, or thinks it knows: on its own it can't tell an answer
  // kept back from a real no.
  #toldTo(organisation: string): Told[] {
    return byZone(this.#state.told.filter((t) => t.organisation === organisation));
  }

  // What one party would know that had every organisation's answers. It could work out
  // which ones were kept back, so those tell it nothing. (A few organisations that share
  // can't, if the reason was yet another one's answers. They may believe a "no" that isn't
  // true.)
  #toldToAll(): Told[] {
    return byZone(this.#state.told.filter((t) => !t.withheld));
  }
}

function byZone(told: readonly Told[]): Told[] {
  const all: Told[] = [];
  for (const { zone, yes, no } of told) {
    const before = all.find((t) => sameShape(t.zone, zone));
    if (before) [before.yes, before.no] = [before.yes || yes, before.no || no];
    else all.push({ zone, yes, no });
  }
  return all;
}

const ignore = (reason: IgnoreReason) => ({ action: "ignore", reason }) as const;
