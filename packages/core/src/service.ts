// The server's side of the protocol: the authorizer's registry, verifier accounts, the
// phone's consent, which commitments it accepts, which questions it passes on, and when an
// answer counts. Data lives in a Store (storeTypes.ts).
// The HTTP API in apps/api is a thin layer over this class. It runs in Node (server.ts), and
// inside a web page for somebody trying QueryGuard out (apps/web/src/local).
//
// The server never sees a phone's coordinates: only device keys, signed Merkle roots with
// their time spans and integrity counts, questions, and proofs.
//
// It carries the authorizer's rules but can't change them: the registry is signed by a
// key that never leaves the admin's browser, each question by its verifier, and the phone
// checks both. The server applies the same rules first, so a question that the phone
// would ignore, or that is over its budget, never reaches the phone.
//
// An answer is judged twice. First the proofs, one for each part of the question: each must
// verify against the question and a batch committed before it was asked, or the answer is
// refused and the question stays open. Then the evidence behind them: the assurance gate
// rates the batches from the phone's signed integrity counts, looks for the site code if
// the zone needs one, and closes the question as PROVED or DENIED (see integrity.ts).
//
// Where the rules make refusals uniform, a "no proof" is quiet: its verifier learns of it
// only when the question runs out, like one that no phone ever answered.
//
// Consent, questions, answers and the registry's editions go into the audit log (audit.ts).
// At most once a minute the server signs how far the log has come, so that phones and
// verifiers can check it (log.ts). A phone can also read everything the server has about it,
// or have it erased.

import type { Groth16Proof, PublicSignals } from "snarkjs";
import type { AuditEntry } from "./audit.ts";
import { randomBytes, sha256, toBase64url } from "./bytes.ts";
import { deviceIdFor, isDevicePublicKey, verifySignature } from "./device.ts";
import { publicSignals, type CircuitName } from "./circuit.ts";
import {
  batchesThatCount,
  entryOf,
  FEWEST_PHONES,
  headcountClaim,
  isField,
  memberMessage,
  MOST_ENTRIES,
  MOST_FROM_ONE,
  openFits,
  verifyHeadcount,
  windowFits,
  type Headcount,
  type Mark,
  type SignedHeadcount,
  type SignedMember,
} from "./headcount.ts";
import { keepingFor } from "./keeping.ts";
import { OWN_ENTRIES, type LoggedJson, type LogJson, type OwnLogJson, type Recorded, type SignedHead } from "./log.ts";
import { signHead } from "./logbook.ts";
import { growTree } from "./merkle.ts";
import { ENTRIES_DEPTH } from "./params.ts";
import { letOthersWork } from "./turns.ts";
import { commitmentMessage, MAX_BATCH_SECONDS, verifyCommitment, type SignedCommitment } from "./commitment.ts";
import { assess, decide, gateFor, isIntegrity, isLate, LATE_AFTER, TAINT_SECONDS, taints, worstOf, type Assurance, type BatchRef } from "./integrity.ts";
import { consentMessage, type SignedConsent } from "./consent.ts";
import { isTaken } from "./invite.ts";
import { bareShape, contains } from "./geo.ts";
import {
  adminMessage,
  declineMessage,
  effectiveWindow,
  inboxMessage,
  MAX_NONCE,
  ownMessage,
  partsFit,
  partsOf,
  proofMessage,
  refuseMessage,
  verifyQuestion,
  type OwnRequest,
  type PhoneResponse,
  type ProofResponse,
  type Query,
  type RootProof,
  type Window,
} from "./protocol.ts";
import {
  credentialFor,
  isName,
  registryProblem,
  sameName,
  SLUG,
  usageOf,
  verifyRegistry,
  zoneOf,
  type Credential,
  type RegisteredZone,
  type SignedRegistry,
} from "./registry.ts";
import { CODE_ARRIVAL_SECONDS, codeHolds, needsCode, SLOT_SECONDS, type OpenedCode } from "./siteCode.ts";
import { SiteScreens, type SiteScreen } from "./siteScreens.ts";
import type { Page, QueryClose, Store, StoredCommitment, StoredHeadcount, StoredQuery, Verifier } from "./storeTypes.ts";
import type {
  Answer,
  ConsentView,
  EditionJson,
  ErasedJson,
  Evidence,
  HeadcountResult,
  HeadcountsJson,
  HeadcountView,
  OpenHeadcount,
  PhoneDataJson,
  PhonesJson,
  ResultJson,
} from "./wire.ts";

export type { Verifier } from "./storeTypes.ts";
export type { ConsentView, QueryState } from "./wire.ts";

export type Reason =
  // the authorizer and the registry
  | "bad-code"
  | "no-authorizer"
  | "bad-registry"
  | "not-next-version"
  // consent and reading the inbox
  | "unknown-verifier"
  | "stale-consent"
  | "bad-invite"
  | "stale-request"
  // asking
  | "bad-window"
  | "bad-nonce"
  | "no-rules"
  | "not-approved"
  | "wrong-purpose"
  | "stale-question"
  | "not-allowed"
  | "over-budget"
  | "repeated"
  // headcounts
  | "needs-code"
  | "too-few-phones"
  | "too-many-batches"
  | "unknown-headcount"
  // commitments
  | "unknown-device"
  | "bad-number"
  | "bad-integrity"
  | "bad-signature"
  | "bad-span"
  | "span-too-long"
  | "from-the-future"
  | "committed-too-late"
  | "overlaps-earlier-batch"
  | "duplicate-root"
  // answers
  | "unknown-query"
  | "not-pending"
  | "expired"
  | "unknown-zone"
  | "wrong-zone"
  | "unknown-commitment"
  | "committed-after-query"
  | "window-not-covered"
  | "invalid-proof";

// `problem` says what is wrong with a registry, for the person publishing it; `root` which
// batch the server doesn't have, for the phone that used it.
export type Refusal = { ok: false; reason: Reason; problem?: string; root?: string };
export type Outcome = { ok: true } | Refusal;

// An answer the server took: how the question closed.
export type Answered = { ok: true; state: QueryClose["state"] };
export type Committed = { ok: true; seq: number; late?: true };

// A question and its answer as its verifier sees them.
export type Result = Query & Answer;

export const resultToJson = (r: Result): ResultJson => ({ ...r, nonce: `${r.nonce}` });

// A request to the admin API, as its signature covers it.
export type AdminRequest = { method: string; url: string; time: number; body?: unknown; signature: string };

// What a phone asks about itself, signed with its key.
export type SignedRequest = { deviceId: string; time: number; signature: string };

export type Rules = {
  maxClockSkew: number; // s: how far ahead of the server clock a phone's clock may run
  maxBatchSpan: number; // s: longest time one batch may cover
  queryTtl: number; // s: the longest a question may stay open
  maxConsentAge: number; // s: a consent change must be signed this close to the server clock
  maxRequestAge: number; // s: the same for a question, an inbox read or an admin request
  setupCodeTtl: number; // s: how long a setup code works
  signLogEvery: number; // s: a new signed head at most this often, so its size doesn't show what others do as they do it
};

export const DEFAULT_RULES: Rules = {
  maxClockSkew: 60,
  maxBatchSpan: MAX_BATCH_SECONDS,
  queryTtl: 600,
  maxConsentAge: 300,
  maxRequestAge: 60,
  setupCodeTtl: 900,
  signLogEvery: 60,
};

// Tokens and setup codes are stored only as this.
async function secretHash(secret: string): Promise<string> {
  return toBase64url(await sha256(new TextEncoder().encode(secret)));
}

const newToken = () => `qgv_${toBase64url(randomBytes(32))}`;

const fresh = (time: number, now: number, maxAge: number) => Number.isSafeInteger(time) && Math.abs(time - now) <= maxAge;

const reject = (reason: Reason): Refusal => ({ ok: false, reason });

// Whether a proof holds, with the circuit's verification key. How it gets at that key is up to
// where this runs.
export type Verify = (signals: PublicSignals, proof: Groth16Proof, circuit?: CircuitName) => Promise<boolean>;

export type ServiceOptions = { now: () => number; store: Store; verify: Verify; rules?: Partial<Rules> };

export class Service {
  readonly #now: () => number;
  readonly #rules: Rules;
  readonly #store: Store;
  readonly #verify: Verify;

  constructor(options: ServiceOptions) {
    this.#now = options.now;
    this.#store = options.store;
    this.#verify = options.verify;
    this.#rules = { ...DEFAULT_RULES, ...options.rules };
  }

  // The site screens waiting to be linked to a zone.
  readonly #screens = new SiteScreens();

  async siteScreen(publicKey: string, name: string): Promise<void> {
    if (!(await isDevicePublicKey(publicKey))) throw new RangeError("not a P-256 public key");
    this.#screens.heard(publicKey, name, this.now());
  }

  siteScreens(): SiteScreen[] {
    return this.#screens.list(this.now());
  }

  // The server clock, in Unix seconds.
  now(): number {
    return this.#now();
  }

  // ---------------- the authorizer and its registry ----------------

  // A code that lets one browser make its key the authorizer's, printed by
  // `npm run admin -- setup`. Only the latest code works, once, for 15 minutes.
  async newSetupCode(): Promise<string> {
    const code = `qga_${toBase64url(randomBytes(18))}`;
    await this.#store.setSetupCode(await secretHash(code), this.#now() + this.#rules.setupCodeTtl);
    return code;
  }

  async claim(code: string, publicKey: string): Promise<Outcome> {
    if (!(await isDevicePublicKey(publicKey))) throw new RangeError("not a P-256 public key");
    return (await this.#store.claimAuthorizer(await secretHash(code), publicKey, this.#now())) ? { ok: true } : reject("bad-code");
  }

  // The same without a code, for a page opened on the server's own computer: whoever is
  // there could run the setup command anyway. The API decides which requests are (local.ts).
  async claimHere(publicKey: string): Promise<Outcome> {
    if (!(await isDevicePublicKey(publicKey))) throw new RangeError("not a P-256 public key");
    await this.#store.claimAuthorizer(undefined, publicKey, this.#now());
    return { ok: true };
  }

  // The authorizer's public key, once there is one.
  async authorizer(): Promise<string | undefined> {
    return this.#store.authorizer();
  }

  // Whether the authorizer signed exactly this request, in the last minute.
  async isAuthorizer({ method, url, time, body, signature }: AdminRequest): Promise<boolean> {
    const authorizer = await this.#store.authorizer();
    if (!authorizer || !fresh(time, this.#now(), this.#rules.maxRequestAge)) return false;
    return verifySignature(authorizer, adminMessage(method, url, time, body), signature);
  }

  // The rules in force: the latest edition, if the current authorizer signed it. A new
  // authorizer starts with none.
  async registry(): Promise<SignedRegistry | undefined> {
    const latest = await this.#store.registry();
    return latest && latest.authorizer === (await this.#store.authorizer()) ? latest.registry : undefined;
  }

  // One edition, in force or not, and who signed it: an answer is judged by the rules of
  // its day.
  async edition(version: number): Promise<EditionJson | undefined> {
    return this.#store.registry(version);
  }

  // The last edition of an authorizer since replaced, until the new one publishes. It no
  // longer counts, but the new one can start from its zones, and carries on its numbers.
  async superseded(): Promise<SignedRegistry | undefined> {
    const latest = await this.#store.registry();
    return latest && latest.authorizer !== (await this.#store.authorizer()) ? latest.registry : undefined;
  }

  async publish(r: SignedRegistry): Promise<Outcome> {
    const authorizer = await this.#store.authorizer();
    if (!authorizer) return reject("no-authorizer");
    const problem = registryProblem(r) ?? (await this.#missingAccount(r)) ?? (await this.#otherLog(r));
    if (problem) return { ok: false, reason: "bad-registry", problem };
    if (!(await verifyRegistry(authorizer, r))) return reject("bad-signature");
    return (await this.#store.publishRegistry(r, authorizer, this.#now())) ? { ok: true } : reject("not-next-version");
  }

  // A phone's consent names a verifier's account, so each approved verifier needs one.
  async #missingAccount(r: SignedRegistry): Promise<string | undefined> {
    for (const { verifierId } of r.verifiers) {
      if (!(await this.#store.verifier(verifierId))) return `The verifier ${verifierId} has no account here.`;
    }
    return undefined;
  }

  // Everyone would hold this server's log to a key it doesn't have.
  async #otherLog(r: SignedRegistry): Promise<string | undefined> {
    const other = r.logKey !== undefined && r.logKey !== (await this.logKey());
    return other ? "The key it names for the server's log isn't this server's." : undefined;
  }

  // ---------------- verifier accounts ----------------

  // Returns the new verifier's token. It is shown once; the server keeps only its hash.
  // The verifiers of one organisation share its budget, so a second spelling of its name
  // becomes the first.
  async createVerifier(verifierId: string, name: string, organisation = name): Promise<string> {
    if (!SLUG.test(verifierId)) {
      throw new RangeError("verifier id must be 3-40 characters: lowercase letters, digits and inner dashes");
    }
    if (!isName(name.trim())) throw new RangeError("verifier name must be 1-80 characters on one line");
    if (!isName(organisation.trim())) throw new RangeError("organisation must be 1-80 characters on one line");
    const known = (await this.#store.verifiers()).find((v) => sameName(v.organisation, organisation));
    const token = newToken();
    const verifier = { verifierId, name: name.trim(), organisation: known?.organisation ?? organisation.trim(), createdAt: this.#now() };
    if (!(await this.#store.addVerifier(verifier, await secretHash(token)))) throw new RangeError(`verifier ${verifierId} already exists`);
    return token;
  }

  // Replaces a verifier's token: the old one stops working at once.
  async renewToken(verifierId: string): Promise<string> {
    const token = newToken();
    if (!(await this.#store.setToken(verifierId, await secretHash(token)))) throw new RangeError(`there's no verifier ${verifierId}`);
    return token;
  }

  // Its token stops working and it can't sign in any more. What it asked stays, and so does
  // its place in the registry until the next edition leaves it out. A new token opens it again.
  async closeVerifier(verifierId: string): Promise<void> {
    if (!(await this.#store.closeVerifier(verifierId, this.#now()))) throw new RangeError(`there's no verifier ${verifierId}`);
  }

  async verifierForToken(token: string): Promise<Verifier | undefined> {
    if (!token) return undefined;
    return this.#store.verifierByTokenHash(await secretHash(token));
  }

  async verifiers(): Promise<Verifier[]> {
    return this.#store.verifiers();
  }

  // The key a verifier's dashboard made. It signs nothing that counts until the
  // authorizer has put it in the registry.
  async submitKey(verifierId: string, publicKey: string): Promise<Outcome> {
    if (!(await isDevicePublicKey(publicKey))) throw new RangeError("not a P-256 public key");
    return (await this.#store.setVerifierKey(verifierId, publicKey, this.#now())) ? { ok: true } : reject("unknown-verifier");
  }

  // ---------------- phones and consent ----------------

  // The phone's id, or undefined if it was erased: that can't be undone with the same key.
  async registerDevice(publicKey: string): Promise<string | undefined> {
    if (!(await isDevicePublicKey(publicKey))) throw new RangeError("not a P-256 device public key");
    const deviceId = await deviceIdFor(publicKey);
    await this.#store.addDevice({ deviceId, publicKey });
    return (await this.#store.device(deviceId))?.deviceId;
  }

  // Undefined if the phone itself signed this in the last minute.
  async #notFrom(publicKey: string | undefined, message: string, { time, signature }: SignedRequest): Promise<Refusal | undefined> {
    if (publicKey === undefined) return reject("unknown-device");
    if (!(await verifySignature(publicKey, message, signature))) return reject("bad-signature");
    return fresh(time, this.#now(), this.#rules.maxRequestAge) ? undefined : reject("stale-request");
  }

  async setConsent(c: SignedConsent): Promise<Outcome> {
    const device = await this.#store.device(c.deviceId);
    if (!device) return reject("unknown-device");
    if (!(await verifySignature(device.publicKey, consentMessage(c), c.signature))) return reject("bad-signature");
    if (c.invite !== undefined && (c.action !== "grant" || !isTaken(c.invite))) return reject("bad-invite");
    if (!(await this.#store.verifier(c.verifierId))) return reject("unknown-verifier");
    const now = this.#now();
    if (!fresh(c.time, now, this.#rules.maxConsentAge)) return reject("stale-consent");
    // A change only counts if it was signed after the current one, so an old grant
    // can't be replayed to undo a revoke. A revoke also closes open questions.
    const record = { deviceId: c.deviceId, verifierId: c.verifierId, granted: c.action === "grant", time: c.time, signature: c.signature, invite: c.invite };
    if ((await this.#store.setConsent(record, now)) === "stale") return reject("stale-consent");
    return { ok: true };
  }

  // The phones that currently let this verifier ask about them, and how much of its
  // organisation's budget with each is used. The phone keeps its own count.
  async phonesFor(verifierId: string): Promise<PhonesJson> {
    const now = this.#now();
    const registry = await this.registry();
    const organisation = await this.#organisationOf(verifierId, registry);
    const budget = registry?.policy.budget ?? 0;
    const times = await this.#store.questionTimes(organisation, now);
    const devices = (await this.#store.devicesConsentingTo(verifierId)).map(({ deviceId, since, invite }) => {
      const { used, nextAt } = usageOf(times.get(deviceId) ?? [], budget, now);
      return { deviceId, since, used, nextAt, invite };
    });
    return { budget, devices, registryVersion: registry?.version ?? null };
  }

  // Whose limits a verifier's questions use: the registry says, once it is approved.
  async #organisationOf(verifierId: string, registry: SignedRegistry | undefined): Promise<string> {
    const approved = registry && credentialFor(registry, verifierId, this.#now());
    return (approved ?? (await this.#store.verifier(verifierId)))?.organisation ?? "";
  }

  // The phone's own view: its open questions, its consent choices, the open headcounts of
  // the verifiers it allows, the number it is counted by, and the version of the registry it
  // should have. Only the phone can read it, with a signature made in the last minute.
  async readInbox(request: SignedRequest): Promise<
    | { ok: true; queries: Query[]; consents: ConsentView[]; registryVersion: number | null; headcounts: OpenHeadcount[]; member: string | null }
    | Refusal
  > {
    const device = await this.#store.device(request.deviceId);
    const refused = await this.#notFrom(device?.publicKey, inboxMessage(request.deviceId, request.time), request);
    if (refused) return refused;
    const headcounts = (await this.#store.openHeadcounts(request.deviceId, this.#now())).map((h) => ({ ...asSigned(h), phones: h.phones }));
    return {
      ok: true,
      queries: await this.pending(request.deviceId),
      consents: await this.#consentsOf(request.deviceId),
      registryVersion: (await this.registry())?.version ?? null,
      headcounts,
      member: await this.#store.member(request.deviceId),
    };
  }

  async #consentsOf(deviceId: string): Promise<ConsentView[]> {
    return (await this.#store.consentsOf(deviceId)).map(({ verifierId, granted, time, invite }) => ({ verifierId, granted, time, ...(invite && { invite }) }));
  }

  // The same check for what else a phone asks about itself. Erasing works twice, for a
  // phone that never heard back the first time.
  async #ownRequest(what: OwnRequest, request: SignedRequest): Promise<Refusal | undefined> {
    const { deviceId, time } = request;
    const publicKey = what === "erase" ? await this.#store.keyOf(deviceId) : (await this.#store.device(deviceId))?.publicKey;
    return this.#notFrom(publicKey, ownMessage(what, deviceId, time), request);
  }

  // The latest entries about this phone in the log, newest first.
  async phoneLog(request: SignedRequest, since?: number): Promise<OwnLogJson | Refusal> {
    const refused = await this.#ownRequest("log", request);
    if (refused) return refused;
    await this.#store.settle(this.#now());
    return this.#own(await this.#store.auditAbout(request.deviceId, OWN_ENTRIES), since);
  }

  // Everything the server has about a phone, and until when.
  async phoneData(request: SignedRequest): Promise<PhoneDataJson | Refusal> {
    const refused = await this.#ownRequest("data", request);
    if (refused) return refused;
    const { deviceId } = request;
    const now = this.#now();
    await this.#store.settle(now);
    const questions = await Promise.all((await this.#store.queriesAbout(deviceId)).map((q) => this.#toResult(q)));
    const { answers } = await this.#store.keeping();
    return {
      deviceId,
      publicKey: (await this.#store.device(deviceId))!.publicKey,
      takenAt: now,
      permissions: await this.#consentsOf(deviceId),
      member: await this.#store.member(deviceId),
      batches: (await this.#store.batchesOf(deviceId)).map(({ keptUntil, ...c }) => ({ ...signedPart(c), receivedAt: c.receivedAt, keptUntil })),
      questions: questions.map((q) => ({ ...resultToJson(q), keptUntil: q.expiresAt + answers })),
      log: await this.#store.auditAbout(deviceId),
    };
  }

  // Delete it all, but for the answers that others have, which are theirs to keep.
  async erase(request: SignedRequest): Promise<ErasedJson | Refusal> {
    const refused = await this.#ownRequest("erase", request);
    if (refused) return refused;
    return { ok: true, ...(await this.#store.eraseDevice(request.deviceId, this.#now()))! };
  }

  // An accepted batch's receipt carries the number the server gave it, so the phone knows
  // which questions it may answer from it: only those numbered after it. It also says if the
  // batch came late, which only counts where the rules let it, for as long as phones remember.
  async commit(c: SignedCommitment): Promise<Committed | Refusal> {
    const device = await this.#store.device(c.deviceId);
    if (!device) return reject("unknown-device");
    if (!isIntegrity(c.integrity)) return reject("bad-integrity"); // the signed message includes them
    if (!(await verifyCommitment(device.publicKey, c))) return reject("bad-signature");
    if (!isField(c.root)) return reject("bad-number");
    // A phone that never got the receipt sends the batch again, perhaps much later: it
    // gets the same receipt, so it doesn't throw away a batch the server has.
    const before = await this.#store.commitment(c.deviceId, c.root);
    if (before && commitmentMessage(before) === commitmentMessage(c)) return receiptOf(before);
    if (!Number.isSafeInteger(c.tFrom) || !Number.isSafeInteger(c.tTo) || c.tFrom > c.tTo) return reject("bad-span");
    const now = this.#now();
    if (c.tTo - c.tFrom > this.#rules.maxBatchSpan) return reject("span-too-long");
    if (c.tTo > now + this.#rules.maxClockSkew) return reject("from-the-future");
    if (now > c.tTo + (await this.#mostDelay())) return reject("committed-too-late");
    // One history per phone: the store checks that each batch starts after the previous
    // one ended, in the same atomic step that saves it.
    const stored = await this.#store.appendCommitment(c, now);
    if (stored === "overlaps") return reject("overlaps-earlier-batch");
    if (stored === "duplicate") return reject("duplicate-root");
    return receiptOf({ seq: stored.seq, tTo: c.tTo, receivedAt: now });
  }

  async #mostDelay(): Promise<number> {
    const policy = (await this.registry())?.policy;
    return policy?.acceptLate ? keepingFor(policy).phone : LATE_AFTER;
  }

  // ---------------- questions ----------------

  // Pass a verifier's signed question on to the phone. It counts only from a verifier the
  // registry approves, for one of its purposes, signed with the key approved for it, fresh,
  // about a phone that currently lets it ask, and within its organisation's budget. An
  // unknown phone gives the same answer as one that doesn't let it ask, so a verifier can't
  // probe which exist.
  async ask(q: Query): Promise<Outcome> {
    if (!Number.isSafeInteger(q.tStart) || !Number.isSafeInteger(q.tEnd) || q.tStart > q.tEnd || !partsFit(q, q.parts)) return reject("bad-window");
    if (q.nonce < 0n || q.nonce >= MAX_NONCE) return reject("bad-nonce");
    const asker = await this.#asker(q, (publicKey) => verifyQuestion(publicKey, q));
    if ("reason" in asker) return asker;
    const open = q.expiresAt - q.issuedAt;
    if (!Number.isSafeInteger(open) || open <= 0 || open > this.#rules.queryTtl) return reject("stale-question");
    const { registry, credential } = asker;
    const added = await this.#store.addQuery(q, { organisation: credential.organisation, budget: registry.policy.budget }, this.#now());
    return added === "ok" ? { ok: true } : reject(added);
  }

  // Who is asking, by the rules in force: a verifier the registry approves, for one of its
  // purposes, with a signature just made with the key approved for it.
  async #asker(
    q: { verifierId: string; purpose: string; issuedAt: number },
    signedWith: (publicKey: string) => Promise<boolean>,
  ): Promise<{ registry: SignedRegistry; credential: Credential } | Refusal> {
    const registry = await this.registry();
    if (!registry) return reject("no-rules");
    const credential = credentialFor(registry, q.verifierId, this.#now());
    if (!credential) return reject("not-approved");
    if (!(await signedWith(credential.publicKey))) return reject("bad-signature");
    if (!credential.purposes.includes(q.purpose)) return reject("wrong-purpose");
    if (!fresh(q.issuedAt, this.#now(), this.#rules.maxRequestAge)) return reject("stale-question");
    return { registry, credential };
  }

  // The phone's inbox: open questions about it.
  async pending(deviceId: string): Promise<Query[]> {
    return (await this.#store.pendingQueries(deviceId, this.#now())).map(toQuery);
  }

  async respond(r: PhoneResponse): Promise<Answered | Refusal> {
    const q = await this.#store.query(r.queryId);
    if (!q) return reject("unknown-query");
    if (q.state !== "waiting") return reject("not-pending");
    if (this.#now() > q.expiresAt) return reject("expired");
    const device = (await this.#store.device(q.deviceId))!;

    if (r.kind === "decline") {
      if (!(await verifySignature(device.publicKey, declineMessage(q.queryId), r.signature))) return reject("bad-signature");
      return this.#close(q, { state: "no-proof", quiet: (await this.registry())?.policy.refusals === "uniform" });
    }
    if (r.kind === "refuse") {
      if (!(await verifySignature(device.publicKey, refuseMessage(q.queryId, r.reason), r.signature))) return reject("bad-signature");
      return this.#close(q, { state: "refused", refusal: r.reason });
    }

    const { proofs } = r;
    if (!Array.isArray(proofs) || proofs.length !== q.parts || !proofs.every(isRootProof)) return reject("invalid-proof");
    if (!(await verifySignature(device.publicKey, proofMessage(r), r.signature))) return reject("bad-signature");
    // The phone may answer for a wider zone than was asked about, but only a registered
    // one that contains all of the question's area.
    const registry = await this.registry();
    const zone = registry?.zones.find((z) => z.zoneId === r.zoneId);
    if (!registry || !zone) return reject("unknown-zone");
    if (!contains(zone, q.zone)) return reject("wrong-zone");

    const parts: Part[] = [];
    for (const [i, part] of partsOf(q, q.parts).entries()) {
      const { root, proof } = proofs[i];
      const batch = await this.#store.commitment(q.deviceId, root);
      if (!batch) return { ...reject("unknown-commitment"), root };
      if (batch.seq > q.seq) return reject("committed-after-query");
      const window = effectiveWindow(part, batch);
      if (!window) return reject("window-not-covered");
      parts.push({ batch, window, proof });
    }
    // The server works out the public inputs itself; nothing the phone says about them counts.
    for (const { batch, window, proof } of parts) {
      const signals = publicSignals({ root: batch.root, nonce: q.nonce, inside: q.side === "inside", area: zone, window });
      if (!(await this.#verify(signals, proof).catch(() => false))) return reject("invalid-proof");
    }

    // The proofs are sound. Whether their evidence is trusted is the assurance gate's call.
    const assurance = await this.#assure(q, zone, parts, r);
    const site = assurance.site === "seen" ? r.site : undefined;
    return this.#close(q, { state: decide(assurance, q.issuedAt), answeredZone: zone, proofs, assurance, site, edition: registry.version });
  }

  // What the gate makes of an answer: the rating of the worst batch behind it; any other
  // batch of the phone rated LOW within an hour of a part's time; the fresh batch the phone
  // named for a step-up, if the server has it and it was sent after the question was asked;
  // and whether a site code came with it, where the zone has a site key.
  async #assure(q: StoredQuery, zone: RegisteredZone, parts: Part[], r: ProofResponse): Promise<Assurance> {
    const { score, level, findings } = worstOf(parts.map(({ batch }) => ({ integrity: batch.integrity, late: isLate(batch) })));
    const late = [...new Set(parts.filter((p) => isLate(p.batch)).map((p) => p.batch.root))];
    const near = await this.#store.commitmentsOverlapping(q.deviceId, q.tStart - TAINT_SECONDS, q.tEnd + TAINT_SECONDS);
    const low = near.find((b) => assess(b.integrity).level === "low" && parts.some((p) => b.root !== p.batch.root && taints(b, p.window)));
    const fresh = r.stepUp === undefined ? undefined : await this.#store.commitment(q.deviceId, r.stepUp);
    return {
      score,
      level,
      findings,
      ...(late.length > 0 && { late }),
      gate: gateFor(level),
      taintedBy: low ? refTo(low) : null,
      stepUp: fresh && fresh.seq > q.seq ? refTo(fresh) : null,
      site: needsCode(zone, q) ? ((await this.#codeSeen(q, zone, r.site)) ? "seen" : "missing") : null,
    };
  }

  // Whether the code the phone opened was scanned at this zone's site in the time asked
  // about, and its batch reached the server while the code was new, before the question.
  async #codeSeen(q: StoredQuery, zone: RegisteredZone, code: OpenedCode | undefined): Promise<boolean> {
    const batch = code && (await this.#store.commitment(q.deviceId, code.root));
    if (!code || !batch || batch.seq > q.seq || batch.receivedAt > code.slot * SLOT_SECONDS + CODE_ARRIVAL_SECONDS) return false;
    return codeHolds(zone, q, code, batch);
  }

  async result(queryId: string): Promise<Result | undefined> {
    const q = await this.#store.query(queryId);
    return q && (await this.#toResult(q));
  }

  // A verifier's questions, newest first, and where to go on from if there are more.
  async results(verifierId: string, page: Page = {}): Promise<{ results: Result[]; next: number | null }> {
    const { limit = 200 } = page;
    const found = await this.#store.queriesBy(verifierId, { ...page, limit: limit + 1 });
    const shown = found.slice(0, limit);
    return { results: await Promise.all(shown.map((q) => this.#toResult(q))), next: found.length > limit ? shown[shown.length - 1].seq : null };
  }

  // Changes whenever one of them does: everything that happens to a question is in the log.
  async resultsStamp(verifierId: string): Promise<number> {
    await this.#store.settle(this.#now());
    return this.#store.lastEntryOf(verifierId);
  }

  // A question nobody answered before it expired reads as NO PROOF, the same as a decline.
  // One that got a quiet "no proof" (it has no time) reads as waiting until then.
  async #toResult(q: StoredQuery): Promise<Result> {
    const open = q.state === "waiting" || (q.state === "no-proof" && q.answeredAt === null);
    const state = !open ? q.state : this.#now() > q.expiresAt ? "no-proof" : "waiting";
    const { answeredAt, refusal, proofs, assurance, edition, asked: logged } = q;
    const answeredZone = q.answeredZone && bareShape(q.answeredZone);
    return { ...asAsked(q), state, answeredAt, answeredZone, refusal, proofs, assurance, edition, evidence: await this.#evidence(q), logged };
  }

  // For an answer with proofs, proved or denied: the phone's key, its signed commitments
  // for the proofs' batches, and those for the batches the gate referred to. They are kept
  // with the answer, even once the phone has been erased.
  async #evidence(q: StoredQuery): Promise<Evidence | null> {
    if (q.proofs === null) return null;
    const publicKey = await this.#store.keyOf(q.deviceId);
    if (publicKey === undefined) return null;
    const signed = async (ref: { root: string } | null | undefined) => {
      const c = ref ? await this.#store.commitment(q.deviceId, ref.root) : undefined;
      return c ? signedPart(c) : null;
    };
    const roots = [...new Set(q.proofs.map((p) => p.root))];
    const commitments = (await Promise.all(roots.map((root) => signed({ root })))).filter((c) => c !== null);
    const scanned = await signed(q.site);
    return {
      publicKey,
      commitments,
      stepUp: await signed(q.assurance?.stepUp),
      taintedBy: await signed(q.assurance?.taintedBy),
      site: q.site && scanned ? { code: q.site, commitment: scanned } : null,
    };
  }

  // The store closes a question only if it is still waiting, so when two answers race,
  // exactly one of them counts.
  async #close(q: StoredQuery, update: QueryClose): Promise<Answered | Refusal> {
    const closed = await this.#store.closeQuery(q.queryId, update, this.#now());
    return closed ? { ok: true, state: update.state } : reject("not-pending");
  }

  // ---------------- anonymous headcounts (headcount.ts) ----------------

  // A phone gives the number it is counted by, or takes it back.
  async setMember(m: SignedMember): Promise<Outcome> {
    const device = await this.#store.device(m.deviceId);
    if (!device) return reject("unknown-device");
    if (!(await verifySignature(device.publicKey, memberMessage(m), m.signature))) return reject("bad-signature");
    if (m.member !== null && !isField(m.member)) return reject("bad-number");
    if (!fresh(m.time, this.#now(), this.#rules.maxConsentAge)) return reject("stale-consent");
    return (await this.#store.setMember(m)) === "ok" ? { ok: true } : reject("stale-consent");
  }

  // Take a verifier's signed headcount of a registered zone, by the same rules as a
  // question, and list what can count in it. The list is fixed from then on.
  async askHeadcount(h: SignedHeadcount): Promise<Outcome> {
    if (!windowFits(h)) return reject("bad-window");
    const asker = await this.#asker(h, (publicKey) => verifyHeadcount(publicKey, h));
    if ("reason" in asker) return asker;
    if (!openFits(h)) return reject("stale-question");
    const { registry, credential } = asker;
    const zone = zoneOf(registry, h.zone);
    if (!zone) return reject("unknown-zone");
    // A site code belongs to one batch, and a mark doesn't say which batch it is from.
    if (zone.siteKey !== undefined) return reject("needs-code");
    const { phones, counting } = await this.#countingFor(h);
    if (phones < FEWEST_PHONES) return reject("too-few-phones");
    if (counting.length > MOST_ENTRIES) return reject("too-many-batches");
    const entries = await entriesFor(counting);
    const list = {
      organisation: credential.organisation,
      edition: registry.version,
      phones,
      entries: entries.map(String),
      entriesRoot: `${(await growTree(entries, ENTRIES_DEPTH)).root}`,
    };
    const added = await this.#store.addHeadcount({ ...asSigned(h), ...list }, registry.policy.budget, this.#now());
    return added === "ok" ? { ok: true } : reject(added);
  }

  // Every batch that can count, from the phones that let this verifier ask and agreed to be
  // counted.
  async #countingFor(h: Headcount): Promise<{ phones: number; counting: Counting[] }> {
    const counting: Counting[] = [];
    let phones = 0;
    for (const { deviceId, member } of await this.#store.membersConsentingTo(h.verifierId)) {
      const near = await this.#store.commitmentsOverlapping(deviceId, h.tStart - TAINT_SECONDS, h.tEnd + TAINT_SECONDS);
      const own = batchesThatCount(h, near).slice(0, MOST_FROM_ONE);
      if (own.length > 0) phones += 1;
      for (const { root } of own) counting.push({ member, root });
      await letOthersWork();
    }
    return { phones, counting };
  }

  // The list a phone proves it is on. Anyone may have it: each entry is a hash that means
  // something only to its own phone.
  async headcountEntries(headcountId: string): Promise<string[] | undefined> {
    return this.#store.entries(headcountId);
  }

  // Count a phone, whichever it is.
  async count(headcountId: string, { nullifier, proof }: Mark): Promise<Outcome> {
    const h = await this.#store.headcount(headcountId);
    if (!h) return reject("unknown-headcount");
    if (h.closed || this.#now() > h.closesAt) return reject("expired");
    if (!isField(nullifier) || !isProof(proof)) return reject("invalid-proof");
    const signals = publicSignals(headcountClaim(h, BigInt(h.entriesRoot), BigInt(nullifier)));
    if (!(await this.#verify(signals, proof, "headcount").catch(() => false))) return reject("invalid-proof");
    return (await this.#store.addMark(headcountId, { nullifier, proof })) ? { ok: true } : reject("expired");
  }

  // A verifier's own headcounts, newest first, and what is left of its organisation's limit.
  async headcountsBy(verifierId: string): Promise<HeadcountsJson> {
    const now = this.#now();
    await this.#store.settle(now);
    const registry = await this.registry();
    const times = await this.#store.headcountTimes(await this.#organisationOf(verifierId, registry), now);
    const headcounts = (await this.#store.headcountsBy(verifierId)).map(asSeen);
    return { headcounts, ...usageOf(times, registry?.policy.budget ?? 0, now) };
  }

  // One of them, with the marks to check it by.
  async headcountResult(verifierId: string, headcountId: string): Promise<HeadcountResult | undefined> {
    await this.#store.settle(this.#now());
    const h = await this.#store.headcount(headcountId);
    if (h?.verifierId !== verifierId) return undefined;
    return { ...asSeen(h), marks: h.shown === null ? null : await this.#store.marks(headcountId) };
  }

  // ---------------- the audit log ----------------

  // The log's entries after `after`, in order, for the authorizer to check.
  async audit(after = 0): Promise<AuditEntry[]> {
    await this.#store.settle(this.#now());
    return this.#store.audit(after);
  }

  // The latest entries about one verifier's own questions, newest first, for it to check.
  async auditOf(verifierId: string, since?: number): Promise<OwnLogJson> {
    await this.#store.settle(this.#now());
    return this.#own(await this.#store.auditOf(verifierId), since);
  }

  // The key that signs the log's heads, for the authorizer's rules to name.
  async logKey(): Promise<string> {
    return (await this.#store.logKey()).publicKey;
  }

  // How much there is here, for whoever looks after the server. It asks the database, so it
  // fails if that does.
  async figures(): Promise<Record<string, number>> {
    return this.#store.figures(this.#now());
  }

  // How far the log has come, signed. With `since`, the size of a head somebody saw before,
  // it comes with the hashes that show the log still begins with all that head covered.
  async log(since?: number): Promise<LogJson> {
    const head = await this.#latestHead();
    const growth = since !== undefined && since <= head.size ? await this.#store.logGrowth(since, head.size) : null;
    return { key: await this.logKey(), head, growth };
  }

  // The log's part in an answer (checkLogged), once a head covers how the question ended.
  async logged(queryId: string): Promise<LoggedJson | undefined> {
    const q = await this.#store.query(queryId);
    if (!q?.asked || q.ended === null) return undefined;
    const head = await this.#latestHead();
    if (q.ended > head.size) return undefined;
    const recorded = async (seq: number) => this.#recorded((await this.#store.auditEntry(seq))!, head.size);
    const evidence = await this.#evidence(q);
    const behind = [...(evidence?.commitments ?? []), evidence?.stepUp, evidence?.site?.commitment];
    const places = [];
    for (const root of new Set(behind.flatMap((c) => (c ? [c.root] : [])))) {
      const place = await this.#store.placeOf(q.deviceId, root);
      if (place) places.push({ root, ...place });
    }
    const entries = [...new Set(places.map((p) => p.entry))].sort((a, b) => a - b);
    return {
      head,
      question: await recorded(q.asked.seq),
      answer: await recorded(q.ended),
      batches: await Promise.all(entries.map(recorded)),
      places,
    };
  }

  // Everyone gets the same head until the next one is due.
  #head: { time: number; signed: Promise<SignedHead> } | undefined;

  #latestHead(): Promise<SignedHead> {
    const now = this.#now();
    if (!this.#head || now - this.#head.time >= this.#rules.signLogEvery) {
      const signed = this.#signHead(now);
      this.#head = { time: now, signed };
      signed.catch(() => (this.#head = undefined)); // the next reader tries again
    }
    return this.#head.signed;
  }

  async #signHead(time: number): Promise<SignedHead> {
    await this.#store.settle(time);
    const { privateKey } = await this.#store.logKey();
    return signHead(privateKey, { ...(await this.#store.logTree()), time });
  }

  async #own(entries: AuditEntry[], since?: number): Promise<OwnLogJson> {
    const log = await this.log(since);
    return { ...log, entries: await Promise.all(entries.map((e) => this.#recorded(e, log.head.size))) };
  }

  async #recorded(entry: AuditEntry, size: number): Promise<Recorded> {
    return { ...entry, path: entry.seq <= size ? await this.#store.logPath(entry.seq, size) : null };
  }
}

type Counting = { member: string; root: string };

// The list for a headcount: an entry for each batch, which takes a while for many. Sorted,
// so their order doesn't show which are one phone's.
async function entriesFor(counting: Counting[]): Promise<bigint[]> {
  const entries: bigint[] = [];
  for (const { member, root } of counting) {
    entries.push(entryOf(BigInt(member), BigInt(root)));
    if (entries.length % 32 === 0) await letOthersWork();
  }
  return entries.sort((a, b) => (a < b ? -1 : 1));
}

// One part of a question: the batch its proof is from, and the time the proof may use.
type Part = { batch: StoredCommitment; window: Window; proof: Groth16Proof };

const receiptOf = (c: { seq: number; tTo: number; receivedAt: number }): Committed => ({ ok: true, seq: c.seq, ...(isLate(c) && { late: true }) });

// The part of a stored commitment the phone signed.
function signedPart(c: StoredCommitment): SignedCommitment {
  const { deviceId, root, tFrom, tTo, integrity, witness, signature } = c;
  return { deviceId, root, tFrom, tTo, integrity, witness, signature };
}

function refTo(c: StoredCommitment): BatchRef {
  return { root: c.root, tFrom: c.tFrom, tTo: c.tTo, level: assess(c.integrity).level };
}

// A stored question exactly as its verifier signed it.
function asAsked(q: StoredQuery): Query {
  const { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, nonce, issuedAt, expiresAt, signature } = q;
  return { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, nonce, issuedAt, expiresAt, signature };
}

// The same for a headcount.
function asSigned(h: SignedHeadcount | StoredHeadcount): SignedHeadcount {
  const { headcountId, verifierId, zone, purpose, tStart, tEnd, issuedAt, closesAt, signature } = h;
  return { headcountId, verifierId, zone: bareShape(zone), purpose, tStart, tEnd, issuedAt, closesAt, signature };
}

function asSeen(h: StoredHeadcount): HeadcountView {
  const { phones, entriesRoot, edition, closed, shown: count } = h;
  return { ...asSigned(h), state: closed ? "closed" : "open", phones, entriesRoot, edition, count };
}

// The same with its number, for the phone's inbox, so the phone can tell which of its
// batches the server had before it.
const toQuery = (q: StoredQuery): Query => ({ ...asAsked(q), seq: q.seq });

function isRootProof(p: unknown): p is RootProof {
  const { root, proof } = (p ?? {}) as { root?: unknown; proof?: unknown };
  return typeof root === "string" && isProof(proof);
}

function isProof(p: unknown): p is Groth16Proof {
  const strings = (x: unknown, n: number) => Array.isArray(x) && x.length === n && x.every((v) => typeof v === "string");
  const { pi_a, pi_b, pi_c } = (p ?? {}) as Partial<Groth16Proof>;
  return strings(pi_a, 3) && Array.isArray(pi_b) && pi_b.length === 3 && pi_b.every((row) => strings(row, 2)) && strings(pi_c, 3);
}
