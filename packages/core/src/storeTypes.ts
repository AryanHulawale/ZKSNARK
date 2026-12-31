// What a store does for the server, and the forms its data has. There are two stores: SQLite
// (store.ts), and one in memory for a server inside a web page (memoryStore.ts).

import type { AuditEntry, AuditHead } from "./audit.ts";
import type { SignedCommitment } from "./commitment.ts";
import type { Tree } from "./hashTree.ts";
import type { Mark, SignedHeadcount } from "./headcount.ts";
import type { Assurance } from "./integrity.ts";
import type { Keeping } from "./keeping.ts";
import type { LogKey } from "./logbook.ts";
import type { Query, RefusalReason, RootProof } from "./protocol.ts";
import type { RegisteredZone, SignedRegistry } from "./registry.ts";
import type { OpenedCode } from "./siteCode.ts";
import type { QueryState } from "./wire.ts";

export const MOST_UNRECORDED = 1024; // batches waiting for the next entry; more get one of their own
export const CLEAN_EVERY = 600; // s: how often old data is looked for

export type Device = { deviceId: string; publicKey: string; lastTo: number | null };
export type NewVerifier = { verifierId: string; name: string; organisation: string; createdAt: number };
// `publicKey` is the last one its dashboard sent in; the registry says which is approved.
export type Verifier = NewVerifier & { publicKey: string | null; keyAt: number | null; closedAt: number | null };
export type ConsentRecord = { deviceId: string; verifierId: string; granted: boolean; time: number; signature: string; invite?: string };
export type StoredCommitment = SignedCommitment & { seq: number; receivedAt: number };
export type { QueryState } from "./wire.ts";
export type StoredQuery = Query & {
  seq: number;
  organisation: string; // whose budget it used
  state: QueryState;
  answeredAt: number | null; // null for a quiet "no proof" too
  answeredZone: RegisteredZone | null; // the zone the proofs are about, as it was then
  refusal: RefusalReason | null; // why QueryGuard refused, if the phone said
  proofs: RootProof[] | null;
  assurance: Assurance | null; // what the assurance gate made of the proofs
  site: OpenedCode | null; // the site code that came with them, if it counted
  edition: number | null; // the registry's edition they were judged by
  asked: AuditHead | null; // its entry in the log; null for one from before the log was signed
  ended: number | null; // the entry that says how it ended
};
export type QueryClose = {
  state: "proved" | "denied" | "refused" | "no-proof";
  quiet?: boolean; // a "no proof" its verifier learns of only when the question runs out
  answeredZone?: RegisteredZone;
  refusal?: RefusalReason;
  proofs?: RootProof[];
  assurance?: Assurance;
  site?: OpenedCode;
  edition?: number;
};

// A headcount as asked, with the server's list of what can count in it.
export type NewHeadcount = SignedHeadcount & { organisation: string; edition: number; phones: number; entries: string[]; entriesRoot: string };
// `shown` is how many phones its verifier is told of, once it has closed; null if too few.
export type StoredHeadcount = Omit<NewHeadcount, "entries"> & { closed: boolean; shown: number | null };

// What erasing a phone deleted, and the answers about it that are kept for those who asked.
export type Erased = { permissions: number; batches: number; answers: number; until: number | null };

// A verifier's webhook, how it is doing, and how many messages are waiting for it.
export type Hook = {
  verifierId: string;
  url: string;
  secret: string;
  madeAt: number;
  lastAt: number | null; // the last try, and what came of it
  lastResult: string | null;
  failingSince: number | null;
  stoppedAt: number | null;
  waiting: number;
};
export type Message = { id: string; verifierId: string; url: string; secret: string; body: string; tries: number };
// `nextAt` is when to try again, or null to give the message up. `stop`: the webhook gets no
// more, now or if nothing has got through for so many seconds when a message is given up.
// The first that gets through after that, or after an outage, makes everything waiting due.
export type Tried = { result: string; worked: boolean; nextAt: number | null; stop: "now" | { after: number } };

// Which of a verifier's questions: `limit` of them, asked before the one with this number,
// about a time that touches this period.
export type Page = { limit?: number; before?: number; from?: number; to?: number };

export interface Store {
  addDevice(d: { deviceId: string; publicKey: string }): Promise<void>;
  device(deviceId: string): Promise<Device | undefined>; // none once it has been erased
  keyOf(deviceId: string): Promise<string | undefined>; // its public key, even then
  eraseDevice(deviceId: string, now: number): Promise<Erased | undefined>; // the same again if it was erased before

  addVerifier(v: NewVerifier, tokenHash: string): Promise<boolean>; // false if the id is taken
  setToken(verifierId: string, tokenHash: string): Promise<boolean>; // which opens a closed one again; false if there's no such account
  closeVerifier(verifierId: string, now: number): Promise<boolean>; // the same
  setVerifierKey(verifierId: string, publicKey: string, now: number): Promise<boolean>; // the same
  verifier(verifierId: string): Promise<Verifier | undefined>;
  verifierByTokenHash(tokenHash: string): Promise<Verifier | undefined>; // none if it is closed
  verifiers(): Promise<Verifier[]>;

  setSetupCode(codeHash: string, expiresAt: number): Promise<void>; // replaces any code before it
  claimAuthorizer(codeHash: string | undefined, publicKey: string, now: number): Promise<boolean>; // uses the code up; none is needed on the server's own computer
  authorizer(): Promise<string | undefined>;
  publishRegistry(r: SignedRegistry, authorizer: string, now: number): Promise<boolean>; // false unless it's the next version
  registry(version?: number): Promise<{ registry: SignedRegistry; authorizer: string } | undefined>; // that edition, or the latest, and who signed it
  keeping(): Promise<Keeping>; // for how long, by the latest edition

  setConsent(c: ConsentRecord, now: number): Promise<"ok" | "stale">;
  consent(deviceId: string, verifierId: string): Promise<ConsentRecord | undefined>;
  consentsOf(deviceId: string): Promise<ConsentRecord[]>;
  devicesConsentingTo(verifierId: string): Promise<{ deviceId: string; since: number; invite: string | null }[]>;

  appendCommitment(c: SignedCommitment, receivedAt: number): Promise<{ seq: number } | "overlaps" | "duplicate">;
  commitment(deviceId: string, root: string): Promise<StoredCommitment | undefined>;
  commitmentsOverlapping(deviceId: string, from: number, to: number): Promise<StoredCommitment[]>; // oldest first
  batchesOf(deviceId: string): Promise<(StoredCommitment & { keptUntil: number })[]>; // all of them, newest first

  addQuery(q: Query, limit: { organisation: string; budget: number }, now: number): Promise<"ok" | "not-allowed" | "repeated" | "over-budget">;
  questionTimes(organisation: string, now: number): Promise<Map<string, number[]>>; // by phone, for the budget
  query(queryId: string): Promise<StoredQuery | undefined>;
  queriesBy(verifierId: string, page?: Page): Promise<StoredQuery[]>; // newest first
  queriesAbout(deviceId: string): Promise<StoredQuery[]>;
  pendingQueries(deviceId: string, now: number): Promise<StoredQuery[]>;
  closeQuery(queryId: string, update: QueryClose, now: number): Promise<boolean>;

  setMember(m: { deviceId: string; member: string | null; time: number }): Promise<"ok" | "stale">;
  member(deviceId: string): Promise<string | null>;
  membersConsentingTo(verifierId: string): Promise<{ deviceId: string; member: string }[]>;

  addHeadcount(h: NewHeadcount, budget: number, now: number): Promise<"ok" | "repeated" | "over-budget">;
  headcountTimes(organisation: string, now: number): Promise<number[]>; // for the daily limit
  headcount(headcountId: string): Promise<StoredHeadcount | undefined>;
  headcountsBy(verifierId: string): Promise<StoredHeadcount[]>; // newest first
  openHeadcounts(deviceId: string, now: number): Promise<StoredHeadcount[]>; // of the verifiers the phone allows
  entries(headcountId: string): Promise<string[] | undefined>; // none once it has closed
  addMark(headcountId: string, mark: Mark): Promise<boolean>; // false if it has closed; the same mark twice is one
  marks(headcountId: string): Promise<Mark[]>;

  settle(now: number): Promise<void>; // log the questions and headcounts that have run out, and delete what is old
  audit(after?: number, limit?: number): Promise<AuditEntry[]>; // the entries after this one, in order
  auditOf(verifierId: string): Promise<AuditEntry[]>; // the latest that concern one verifier, newest first
  auditAbout(deviceId: string, limit?: number): Promise<AuditEntry[]>; // the same for a phone; all of them, unless told
  auditEntry(seq: number): Promise<AuditEntry | undefined>;
  lastEntryOf(verifierId: string): Promise<number>; // the number of the latest one, or 0

  logKey(): Promise<LogKey>; // made the first time it is asked for
  logTree(): Promise<Tree>; // over all entries so far
  logGrowth(from: number, to: number): Promise<string[]>;
  logPath(seq: number, size: number): Promise<string[]>; // from an entry to the root over the first `size`
  placeOf(deviceId: string, root: string): Promise<{ entry: number; index: number; path: string[] } | undefined>; // where a batch is on record

  setHook(h: { verifierId: string; url: string; secret: string }, now: number): Promise<void>; // in the place of the one before; what is waiting goes to the new one
  removeHook(verifierId: string): Promise<boolean>; // with what is waiting; false if there was none
  hook(verifierId: string): Promise<Hook | undefined>;
  hooksDue(now: number): Promise<string[]>; // the verifiers something is due for, the longest due first
  messagesDue(verifierId: string, now: number, limit: number): Promise<Message[]>;
  messageTried(m: Message, now: number, t: Tried): Promise<void>; // nothing changes if the webhook was set again since

  figures(now: number): Promise<Record<string, number>>; // for a monitoring system; quick to work out, however much there is
}
