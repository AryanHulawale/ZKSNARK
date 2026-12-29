// Where the server keeps its data: SQLite, through Node's built-in node:sqlite.
//
// The Store interface is async so that a PostgreSQL version can replace this one later
// without touching the server's rules. The operations that must not race are done
// inside the store, atomically:
//   - accepting a batch: the "starts after the previous batch" check and the insert;
//   - taking a question: the phone's consent, the organisation's budget and the insert;
//   - closing a question: only a question that is still waiting can be closed, whether it
//     closes as proved, denied by the assurance gate, refused by QueryGuard or with no proof
//     (a quiet "no proof" leaves everything its verifier can see as if none had come);
//   - changing consent: only a change signed later than the current one counts, and a
//     revoke closes that verifier's waiting questions in the same step;
//   - publishing a registry: only the next version number is accepted;
//   - using up a setup code;
//   - taking a headcount within the organisation's daily limit, counting each mark in it
//     once, and closing it: only what may be shown is kept (headcount.ts);
//   - erasing a phone.
// Each change to consent, questions, answers, headcounts, the registry or the authorizer
// appends its entry to the audit log in the same step (audit.ts), so neither happens without
// the other. A question or headcount that runs out gets its entry before whatever is logged
// next, and so do the batches that came since the last entry. With the entry that says how a
// question ended goes the message to its verifier's webhook, if it has one (hooks.ts).
//
// No table has a column for a phone's coordinates: the server never receives any. A
// batch's integrity counts are kept with it, so the gate can find suspicious batches near
// a proof's time. Verifier tokens and setup codes are stored only as SHA-256 hashes.

import { existsSync, renameSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { SignedCommitment } from "./commitment.ts";
import type { Shape } from "./geo.ts";
import type { Tree } from "./hashTree.ts";
import { shownCount, type Mark, type SignedHeadcount } from "./headcount.ts";
import { isoTime, newHookId, type HookEvent } from "./hooks.ts";
import type { Assurance, Integrity } from "./integrity.ts";
import { keepingFor, type Keeping } from "./keeping.ts";
import { batchText, OWN_ENTRIES } from "./log.ts";
import { growthPath, inclusionPath, leafOf, makeLogKey, newSalt, nodeOf, rootOf, textHash, treeOver, type LogKey, type Nodes } from "./logbook.ts";
import type { Query, RefusalReason, RootProof, Side } from "./protocol.ts";
import { auditText, NO_HEAD, phoneText, type AuditEntry, type AuditHead, type AuditType } from "./audit.ts";
import { BUDGET_SECONDS, usageOf, type RegisteredZone, type SignedRegistry } from "./registry.ts";
import type { OpenedCode } from "./siteCode.ts";
import type { QueryState } from "./wire.ts";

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

// Each version of the database is the one before it, changed. One from version 4 on is
// brought up to date in place.
const OLDEST = 4;

const HEADCOUNT_TABLES = `
CREATE TABLE members (
  device_id TEXT PRIMARY KEY REFERENCES devices (device_id),
  member    TEXT,                      -- a hash of a secret only the phone has; NULL if it won't be counted
  time      INTEGER NOT NULL           -- when the phone signed this
);

CREATE TABLE headcounts (
  headcount_id TEXT PRIMARY KEY,       -- a hash of what was asked
  verifier_id  TEXT NOT NULL REFERENCES verifiers (verifier_id),
  organisation TEXT NOT NULL,          -- as the registry had it: whose daily limit it uses
  zone         TEXT NOT NULL,          -- JSON
  purpose      TEXT NOT NULL,
  t_start      INTEGER NOT NULL,
  t_end        INTEGER NOT NULL,
  issued_at    INTEGER NOT NULL,
  closes_at    INTEGER NOT NULL,
  signature    TEXT NOT NULL,          -- the verifier's, over what was asked
  edition      INTEGER NOT NULL,       -- the registry's version it was asked under
  phones       INTEGER NOT NULL,       -- how many phones could be counted
  entries      TEXT,                   -- JSON: a hash for each batch that can count; NULL once it closes
  entries_root TEXT NOT NULL,
  closed       INTEGER NOT NULL DEFAULT 0,
  shown        INTEGER                 -- how many phones its verifier is told of; NULL if too few, or still open
);
CREATE INDEX headcounts_by_verifier ON headcounts (verifier_id, issued_at);
CREATE INDEX headcounts_by_organisation ON headcounts (organisation, issued_at);
CREATE INDEX headcounts_open ON headcounts (closes_at) WHERE closed = 0;

-- One for each phone counted. They are stored in the order of the marks themselves, and
-- nothing says when one came or from whom.
CREATE TABLE marks (
  headcount_id TEXT NOT NULL REFERENCES headcounts (headcount_id),
  nullifier    TEXT NOT NULL,
  proof        TEXT NOT NULL,          -- JSON
  PRIMARY KEY (headcount_id, nullifier)
) WITHOUT ROWID;
`;

const LOG_TABLES = `
-- The hash tree over the audit log (logbook.ts): the hash over each whole subtree. Level 0
-- has a leaf for every entry.
CREATE TABLE log_nodes (
  level INTEGER NOT NULL,
  place INTEGER NOT NULL,
  hash  BLOB NOT NULL,
  PRIMARY KEY (level, place)
) WITHOUT ROWID;

CREATE TABLE log_key (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  public_key  TEXT NOT NULL,           -- the authorizer's rules name it
  private_key TEXT NOT NULL            -- signs how far the log has come, and nothing else
);

-- Which phone an entry is about, until that phone is erased. The entry's details hold only a
-- hash of these two; they aren't hashed themselves.
ALTER TABLE audit ADD COLUMN device_id TEXT;
ALTER TABLE audit ADD COLUMN salt TEXT;
CREATE INDEX audit_by_device ON audit (device_id, seq);

ALTER TABLE devices ADD COLUMN erased_at INTEGER;

ALTER TABLE commitments ADD COLUMN entry INTEGER;        -- the entry that put it on record; 0 for one from before that was done
ALTER TABLE commitments ADD COLUMN place TEXT;           -- JSON: where in that entry's tree
ALTER TABLE commitments ADD COLUMN needed_until INTEGER; -- an answer that is kept rests on it
CREATE INDEX commitments_unrecorded ON commitments (seq) WHERE entry IS NULL;

ALTER TABLE queries ADD COLUMN asked_entry INTEGER;      -- its entries in the log: when it was asked,
ALTER TABLE queries ADD COLUMN ended_entry INTEGER;      -- and how it ended

UPDATE commitments SET entry = 0;
UPDATE audit SET device_id = json_extract(details, '$.deviceId');
`;

const SERVICE_TABLES = `
ALTER TABLE verifiers ADD COLUMN closed_at INTEGER;  -- its token opens nothing any more
ALTER TABLE consents ADD COLUMN invite TEXT;         -- which invitation the phone took up (invite.ts)
CREATE INDEX queries_by_time ON queries (verifier_id, t_end);

-- Where a verifier wants to be told that a question has ended (hooks.ts), and what is still to
-- be sent there.
CREATE TABLE hooks (
  verifier_id   TEXT PRIMARY KEY REFERENCES verifiers (verifier_id),
  url           TEXT NOT NULL,
  secret        TEXT NOT NULL,         -- signs what is sent, so a hash of it wouldn't do
  made_at       INTEGER NOT NULL,
  last_at       INTEGER,               -- the last try, and what came of it
  last_result   TEXT,
  failing_since INTEGER,               -- the first try since one last worked
  stopped_at    INTEGER                -- given up, until it is set again
);
CREATE TABLE deliveries (
  delivery_id TEXT PRIMARY KEY,
  verifier_id TEXT NOT NULL REFERENCES hooks (verifier_id) ON DELETE CASCADE,
  body        TEXT NOT NULL,           -- JSON, signed exactly as written here
  made_at     INTEGER NOT NULL,
  tries       INTEGER NOT NULL DEFAULT 0,
  next_at     INTEGER NOT NULL
);
CREATE INDEX deliveries_due ON deliveries (next_at);
`;

const FIRST_TABLES = `
CREATE TABLE counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  n  INTEGER NOT NULL                  -- one sequence for batches and questions, so their order is exact
);
INSERT INTO counter (id, n) VALUES (1, 0);

CREATE TABLE authorizer (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL             -- whoever holds its private key writes the registry
);

CREATE TABLE setup_code (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  code_hash  TEXT NOT NULL,            -- SHA-256 of the one code that can name an authorizer
  expires_at INTEGER NOT NULL
);

CREATE TABLE registries (
  version    INTEGER PRIMARY KEY,
  registry   TEXT NOT NULL,            -- JSON: the whole signed edition
  authorizer TEXT NOT NULL             -- the key that signed it
);

CREATE TABLE devices (
  device_id  TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  last_to    INTEGER                   -- end of the latest accepted batch
);

CREATE TABLE verifiers (
  verifier_id  TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  organisation TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,   -- SHA-256 of the token; the token itself is never stored
  created_at   INTEGER NOT NULL,
  public_key   TEXT,                   -- the last key its dashboard sent in, approved or not
  key_at       INTEGER
);

CREATE TABLE consents (
  device_id   TEXT NOT NULL REFERENCES devices (device_id),
  verifier_id TEXT NOT NULL REFERENCES verifiers (verifier_id),
  granted     INTEGER NOT NULL CHECK (granted IN (0, 1)),
  time        INTEGER NOT NULL,        -- when the phone signed this change
  signature   TEXT NOT NULL,           -- the phone's signature over it
  PRIMARY KEY (device_id, verifier_id)
);

CREATE TABLE commitments (
  device_id   TEXT NOT NULL REFERENCES devices (device_id),
  root        TEXT NOT NULL,
  t_from      INTEGER NOT NULL,
  t_to        INTEGER NOT NULL,
  integrity   TEXT NOT NULL,           -- JSON: the counts the phone signed with the root
  witness     TEXT NOT NULL,           -- a salted hash of a site code, or random
  signature   TEXT NOT NULL,
  seq         INTEGER NOT NULL UNIQUE,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, root)
);
CREATE INDEX commitments_by_time ON commitments (device_id, t_from);

CREATE TABLE queries (
  query_id       TEXT PRIMARY KEY,     -- a hash of the question
  verifier_id    TEXT NOT NULL REFERENCES verifiers (verifier_id),
  organisation   TEXT NOT NULL,        -- as the registry had it: whose budget the question uses
  device_id      TEXT NOT NULL REFERENCES devices (device_id),
  zone           TEXT NOT NULL,        -- JSON: the area asked about
  side           TEXT NOT NULL CHECK (side IN ('inside', 'outside')),
  parts          INTEGER NOT NULL,     -- how many equal parts of the time it asks about, each for itself
  purpose        TEXT NOT NULL,
  t_start        INTEGER NOT NULL,
  t_end          INTEGER NOT NULL,
  nonce          TEXT NOT NULL,
  issued_at      INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  signature      TEXT NOT NULL,        -- the verifier's, over the question
  seq            INTEGER NOT NULL UNIQUE,
  state          TEXT NOT NULL CHECK (state IN ('waiting', 'proved', 'denied', 'refused', 'no-proof')),
  answered_at    INTEGER,
  answered_zone  TEXT,                 -- JSON: the registered zone the proofs are about
  refusal        TEXT,                 -- why QueryGuard refused, if the phone said
  proofs         TEXT,                 -- JSON: one for each part, each with its batch's root
  assurance      TEXT,                 -- JSON: what the assurance gate made of them
  site           TEXT,                 -- JSON: the site code that came with them
  edition        INTEGER,              -- the registry's version they were judged by
  logged         INTEGER NOT NULL DEFAULT 0 -- whether the audit log says how it ended
);
CREATE INDEX queries_by_device ON queries (device_id, state);
CREATE INDEX queries_by_verifier ON queries (verifier_id, seq);
CREATE INDEX queries_by_organisation ON queries (organisation, device_id);
CREATE INDEX queries_unlogged ON queries (expires_at) WHERE logged = 0;

CREATE TABLE audit (
  seq         INTEGER PRIMARY KEY,
  time        INTEGER NOT NULL,
  type        TEXT NOT NULL,
  details     TEXT NOT NULL,           -- JSON, hashed exactly as written here
  prev_hash   TEXT NOT NULL,           -- the hash of the entry before
  hash        TEXT NOT NULL,
  verifier_id TEXT                     -- the verifier it concerns, to look its entries up by; not hashed
);
CREATE INDEX audit_by_verifier ON audit (verifier_id, seq);
`;

const STEPS = [FIRST_TABLES, HEADCOUNT_TABLES, LOG_TABLES, SERVICE_TABLES]; // to version 4, 5, 6 and 7
const SCHEMA_VERSION = OLDEST + STEPS.length - 1;

const MOST_UNRECORDED = 1024; // batches waiting for the next entry; more get one of their own
const CLEAN_EVERY = 600; // s: how often old data is looked for

type Row = Record<string, string | number | bigint | null | Uint8Array>;
type Details = { verifierId?: string; deviceId?: string } & Record<string, unknown>;

const num = (v: Row[string]) => Number(v);
const str = (v: Row[string]) => String(v);
const orNull = <T>(v: Row[string], f: (v: Row[string]) => T): T | null => (v === null ? null : f(v));
const json = <T>(v: Row[string]) => JSON.parse(str(v)) as T;
const jsonOrNull = (v: object | undefined) => (v === undefined ? null : JSON.stringify(v));

// A question counts against the budget from its answer on, or, while it has none, as if
// it were answered at the last moment. That is never earlier than the phone counts it.
const COUNTED_AT = "COALESCE(answered_at, expires_at)";
// The phone doesn't count a question it refused for the budget, so neither does this.
const COUNTS = "refusal IS NOT 'over-budget'";

function toVerifier(row: Row): Verifier {
  return {
    verifierId: str(row.verifier_id),
    name: str(row.name),
    organisation: str(row.organisation),
    createdAt: num(row.created_at),
    publicKey: orNull(row.public_key, str),
    keyAt: orNull(row.key_at, num),
    closedAt: orNull(row.closed_at, num),
  };
}

function toConsent(row: Row): ConsentRecord {
  return {
    deviceId: str(row.device_id),
    verifierId: str(row.verifier_id),
    granted: num(row.granted) === 1,
    time: num(row.time),
    signature: str(row.signature),
    ...(row.invite !== null && { invite: str(row.invite) }),
  };
}

function toStoredQuery(row: Row): StoredQuery {
  return {
    queryId: str(row.query_id),
    verifierId: str(row.verifier_id),
    organisation: str(row.organisation),
    deviceId: str(row.device_id),
    zone: json<Shape>(row.zone),
    side: str(row.side) as Side,
    parts: num(row.parts),
    purpose: str(row.purpose),
    tStart: num(row.t_start),
    tEnd: num(row.t_end),
    nonce: BigInt(str(row.nonce)),
    issuedAt: num(row.issued_at),
    expiresAt: num(row.expires_at),
    signature: str(row.signature),
    seq: num(row.seq),
    state: str(row.state) as QueryState,
    answeredAt: orNull(row.answered_at, num),
    answeredZone: orNull(row.answered_zone, json<RegisteredZone>),
    refusal: orNull(row.refusal, str) as RefusalReason | null,
    proofs: orNull(row.proofs, json<RootProof[]>),
    assurance: orNull(row.assurance, json<Assurance>),
    site: orNull(row.site, json<OpenedCode>),
    edition: orNull(row.edition, num),
    asked: row.asked_hash === null ? null : { seq: num(row.asked_entry), hash: str(row.asked_hash) },
    ended: orNull(row.ended_entry, num),
  };
}

const QUERIES = "SELECT q.*, a.hash AS asked_hash FROM queries q LEFT JOIN audit a ON a.seq = q.asked_entry";

function toCommitment(row: Row): StoredCommitment {
  return {
    deviceId: str(row.device_id),
    root: str(row.root),
    tFrom: num(row.t_from),
    tTo: num(row.t_to),
    integrity: json<Integrity>(row.integrity),
    witness: str(row.witness),
    signature: str(row.signature),
    seq: num(row.seq),
    receivedAt: num(row.received_at),
  };
}

function toHeadcount(row: Row): StoredHeadcount {
  return {
    headcountId: str(row.headcount_id),
    verifierId: str(row.verifier_id),
    organisation: str(row.organisation),
    zone: json<Shape>(row.zone),
    purpose: str(row.purpose),
    tStart: num(row.t_start),
    tEnd: num(row.t_end),
    issuedAt: num(row.issued_at),
    closesAt: num(row.closes_at),
    signature: str(row.signature),
    edition: num(row.edition),
    phones: num(row.phones),
    entriesRoot: str(row.entries_root),
    closed: num(row.closed) === 1,
    shown: orNull(row.shown, num),
  };
}

function toAuditEntry(row: Row): AuditEntry {
  return {
    seq: num(row.seq),
    time: num(row.time),
    type: str(row.type) as AuditType,
    details: str(row.details),
    prevHash: str(row.prev_hash),
    hash: str(row.hash),
    ...(row.salt === null ? {} : { phone: { deviceId: str(row.device_id), salt: str(row.salt) } }),
  };
}

// The database in a file. One from before version 4 can't be carried over: whatever is
// signed in it has changed form. It is kept under another name, and a new one started.
export function openStore(file: string): { store: SqliteStore; setAside?: string } {
  const version = existsSync(file) ? versionIn(file) : 0;
  if (version === 0 || version >= OLDEST) return { store: lasting(file) };
  const { dir, name, ext } = path.parse(file);
  const named = (n: number) => path.join(dir, `${name} (version ${version}${n > 1 ? `, ${n}` : ""})${ext}`);
  let n = 1;
  while (existsSync(named(n))) n += 1;
  try {
    renameSync(file, named(n));
  } catch {
    throw new Error(`${file} is from an earlier version, and another program is using it. Stop that program, then try again.`);
  }
  return { store: lasting(file), setAside: named(n) };
}

export const WAIT_MS = 5000; // for another program that is writing

// A database file that several programs use at once: the server, and the commands. Reading
// doesn't wait for writing then, and writing waits its turn instead of failing. What is
// written is on the disk before anybody hears that it was accepted.
function lasting(file: string): SqliteStore {
  const db = new DatabaseSync(file, { timeout: WAIT_MS });
  try {
    const store = new SqliteStore(db); // which looks at its version first
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Whether this code can use a database of this version, as it is or after bringing it up to date.
export const isKnownVersion = (version: number) => version >= OLDEST && version <= SCHEMA_VERSION;

function versionIn(file: string): number {
  const db = new DatabaseSync(file);
  try {
    return versionOf(db);
  } finally {
    db.close();
  }
}

const versionOf = (db: DatabaseSync) => num((db.prepare("PRAGMA user_version").get() as Row).user_version);

export class SqliteStore implements Store {
  readonly #db: DatabaseSync;
  readonly #node: StatementSync;
  #cleanAt = 0; // when to look for old data next
  #kept: { version: number; keeping: Keeping } | undefined;

  // A file path, ":memory:" (the default, for tests), or an open database. `asItIs` is for
  // only reading one, of any version.
  constructor(location: string | DatabaseSync = ":memory:", { asItIs = false } = {}) {
    this.#db = typeof location === "string" ? new DatabaseSync(location) : location;
    this.#db.exec("PRAGMA foreign_keys = ON");
    try {
      if (!asItIs) this.#bringUpToDate();
      this.#node = this.#db.prepare("SELECT hash FROM log_nodes WHERE level = ? AND place = ?");
    } catch (error) {
      if (typeof location === "string") this.#db.close();
      throw error;
    }
  }

  #bringUpToDate(): void {
    const version = versionOf(this.#db);
    if (version === SCHEMA_VERSION) return;
    if (version !== 0 && (version < OLDEST || version > SCHEMA_VERSION)) {
      throw new Error(
        `database has schema version ${version}, this code needs ${SCHEMA_VERSION}: ` +
          "move the old database file aside to start a fresh one",
      );
    }
    this.#transaction(() => {
      for (const step of STEPS.slice(version === 0 ? 0 : version - OLDEST + 1)) this.#db.exec(step);
      if (version < 6) this.#treeForOldLog(); // from then on there is one
      this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  close(): void {
    this.#db.close();
  }

  // ---- devices ----

  async addDevice({ deviceId, publicKey }: { deviceId: string; publicKey: string }): Promise<void> {
    this.#db.prepare("INSERT OR IGNORE INTO devices (device_id, public_key) VALUES (?, ?)").run(deviceId, publicKey);
  }

  async device(deviceId: string): Promise<Device | undefined> {
    const row = this.#db.prepare("SELECT * FROM devices WHERE device_id = ? AND erased_at IS NULL").get(deviceId) as Row | undefined;
    return row && { deviceId: str(row.device_id), publicKey: str(row.public_key), lastTo: orNull(row.last_to, num) };
  }

  async keyOf(deviceId: string): Promise<string | undefined> {
    const row = this.#db.prepare("SELECT public_key FROM devices WHERE device_id = ?").get(deviceId) as Row | undefined;
    return row && str(row.public_key);
  }

  // Everything goes but the answers about the phone, which are the records of those who asked:
  // they, and the batches they rest on, are kept as long as any other answer. The entries
  // in the log stay, but no longer say which phone they are about. The phone's key stays
  // marked as erased, so that nothing it signed before brings it back.
  async eraseDevice(deviceId: string, now: number): Promise<Erased | undefined> {
    return this.#transaction(() => {
      const device = this.#db.prepare("SELECT erased_at FROM devices WHERE device_id = ?").get(deviceId) as Row | undefined;
      if (!device) return undefined;
      this.#logEnded(now);
      const waiting = this.#db
        .prepare("UPDATE queries SET state = 'no-proof', answered_at = ?, logged = 1 WHERE device_id = ? AND logged = 0 RETURNING query_id, verifier_id")
        .all(now, deviceId) as Row[];
      for (const row of waiting) this.#ended(str(row.query_id), this.#append("answer", now, { queryId: str(row.query_id), verifierId: str(row.verifier_id), deviceId, state: "no-proof" }));
      const gone = (sql: string) => Number(this.#db.prepare(sql).run(deviceId).changes);
      const permissions = gone("DELETE FROM consents WHERE device_id = ?");
      const batches = gone("DELETE FROM commitments WHERE device_id = ? AND needed_until IS NULL");
      gone("DELETE FROM members WHERE device_id = ?");
      const kept = this.#db.prepare("SELECT COUNT(*) AS n, MAX(expires_at) AS last FROM queries WHERE device_id = ?").get(deviceId) as Row;
      const erased = { permissions, batches, answers: num(kept.n), until: orNull(kept.last, (last) => num(last) + this.#keeping().answers) };
      if (device.erased_at === null) {
        this.#append("erasure", now, { deviceId, permissions, batches, answers: erased.answers });
        this.#db.prepare("UPDATE devices SET erased_at = ? WHERE device_id = ?").run(now, deviceId);
      }
      gone("UPDATE audit SET device_id = NULL, salt = NULL WHERE device_id = ?");
      return erased;
    });
  }

  // ---- verifiers ----

  async addVerifier(v: NewVerifier, tokenHash: string): Promise<boolean> {
    const result = this.#db
      .prepare("INSERT OR IGNORE INTO verifiers (verifier_id, name, organisation, token_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(v.verifierId, v.name, v.organisation, tokenHash, v.createdAt);
    return Number(result.changes) === 1;
  }

  async setToken(verifierId: string, tokenHash: string): Promise<boolean> {
    const result = this.#db.prepare("UPDATE verifiers SET token_hash = ?, closed_at = NULL WHERE verifier_id = ?").run(tokenHash, verifierId);
    return Number(result.changes) === 1;
  }

  async closeVerifier(verifierId: string, now: number): Promise<boolean> {
    const result = this.#db.prepare("UPDATE verifiers SET closed_at = COALESCE(closed_at, ?) WHERE verifier_id = ?").run(now, verifierId);
    await this.removeHook(verifierId);
    return Number(result.changes) === 1;
  }

  async setVerifierKey(verifierId: string, publicKey: string, now: number): Promise<boolean> {
    const result = this.#db.prepare("UPDATE verifiers SET public_key = ?, key_at = ? WHERE verifier_id = ?").run(publicKey, now, verifierId);
    return Number(result.changes) === 1;
  }

  async verifier(verifierId: string): Promise<Verifier | undefined> {
    const row = this.#db.prepare("SELECT * FROM verifiers WHERE verifier_id = ?").get(verifierId) as Row | undefined;
    return row && toVerifier(row);
  }

  async verifierByTokenHash(tokenHash: string): Promise<Verifier | undefined> {
    const row = this.#db.prepare("SELECT * FROM verifiers WHERE token_hash = ? AND closed_at IS NULL").get(tokenHash) as Row | undefined;
    return row && toVerifier(row);
  }

  async verifiers(): Promise<Verifier[]> {
    return (this.#db.prepare("SELECT * FROM verifiers ORDER BY name, verifier_id").all() as Row[]).map(toVerifier);
  }

  // ---- the authorizer and its registry ----

  async setSetupCode(codeHash: string, expiresAt: number): Promise<void> {
    this.#db.prepare("INSERT OR REPLACE INTO setup_code (id, code_hash, expires_at) VALUES (1, ?, ?)").run(codeHash, expiresAt);
  }

  async claimAuthorizer(codeHash: string | undefined, publicKey: string, now: number): Promise<boolean> {
    return this.#transaction(() => {
      if (codeHash !== undefined) {
        const used = this.#db.prepare("DELETE FROM setup_code WHERE code_hash = ? AND expires_at >= ?").run(codeHash, now);
        if (Number(used.changes) !== 1) return false;
      }
      this.#db.prepare("INSERT OR REPLACE INTO authorizer (id, public_key) VALUES (1, ?)").run(publicKey);
      this.#log("authorizer", now, { publicKey });
      return true;
    });
  }

  async authorizer(): Promise<string | undefined> {
    const row = this.#db.prepare("SELECT public_key FROM authorizer").get() as Row | undefined;
    return row && str(row.public_key);
  }

  async publishRegistry(r: SignedRegistry, authorizer: string, now: number): Promise<boolean> {
    return this.#transaction(() => {
      const last = this.#db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM registries").get() as Row;
      if (r.version !== num(last.version) + 1) return false;
      const longer = keepingFor(r.policy).answers - this.#keeping().answers;
      this.#db.prepare("INSERT INTO registries (version, registry, authorizer) VALUES (?, ?, ?)").run(r.version, JSON.stringify(r), authorizer);
      // The answers that are there already go by the new rules too, with the batches they rest on.
      if (longer !== 0) this.#db.prepare("UPDATE commitments SET needed_until = needed_until + ? WHERE needed_until IS NOT NULL").run(longer);
      if (longer < 0) this.#cleanAt = 0;
      this.#log("registry", now, { version: r.version, zones: r.zones.length, verifiers: r.verifiers.length, signature: r.signature });
      return true;
    });
  }

  async keeping(): Promise<Keeping> {
    return this.#keeping();
  }

  // Read from the latest edition once: it can be long.
  #keeping(): Keeping {
    const version = num((this.#db.prepare("SELECT COALESCE(MAX(version), 0) AS n FROM registries").get() as Row).n);
    if (this.#kept?.version !== version) {
      const row = this.#db.prepare("SELECT json_extract(registry, '$.policy') AS policy FROM registries WHERE version = ?").get(version) as Row | undefined;
      this.#kept = { version, keeping: keepingFor(row && json(row.policy)) };
    }
    return this.#kept.keeping;
  }

  async registry(version?: number): Promise<{ registry: SignedRegistry; authorizer: string } | undefined> {
    const row = this.#db
      .prepare("SELECT * FROM registries WHERE ?1 IS NULL OR version = ?1 ORDER BY version DESC LIMIT 1")
      .get(version ?? null) as Row | undefined;
    return row && { registry: json<SignedRegistry>(row.registry), authorizer: str(row.authorizer) };
  }

  // ---- consent ----

  async setConsent(c: ConsentRecord, now: number): Promise<"ok" | "stale"> {
    return this.#transaction(() => {
      const current = this.#db
        .prepare("SELECT time FROM consents WHERE device_id = ? AND verifier_id = ?")
        .get(c.deviceId, c.verifierId) as Row | undefined;
      if (current && c.time <= num(current.time)) return "stale";
      this.#db
        .prepare(
          // The invitation it took up lasts until it takes up another, or stops the verifier.
          `INSERT INTO consents (device_id, verifier_id, granted, time, signature, invite) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (device_id, verifier_id) DO UPDATE
           SET granted = excluded.granted, time = excluded.time, signature = excluded.signature,
               invite = CASE WHEN excluded.granted = 1 THEN COALESCE(excluded.invite, invite) END`,
        )
        .run(c.deviceId, c.verifierId, c.granted ? 1 : 0, c.time, c.signature, c.invite ?? null);
      const closed = c.granted
        ? []
        : (this.#db
            .prepare(
              `UPDATE queries SET state = 'no-proof', answered_at = ?, logged = 1
               WHERE device_id = ? AND verifier_id = ? AND state = 'waiting' RETURNING query_id`,
            )
            .all(now, c.deviceId, c.verifierId) as Row[]);
      const ids = closed.map((row) => str(row.query_id));
      const entry = this.#log("consent", now, {
        verifierId: c.verifierId,
        deviceId: c.deviceId,
        action: c.granted ? "grant" : "revoke",
        time: c.time,
        signed: textHash(c.signature), // the signature itself could tie the entry to an erased phone
        closed: ids.length > 0 ? ids : undefined,
      });
      for (const id of ids) this.#ended(id, entry);
      return "ok";
    });
  }

  async consent(deviceId: string, verifierId: string): Promise<ConsentRecord | undefined> {
    const row = this.#db
      .prepare("SELECT * FROM consents WHERE device_id = ? AND verifier_id = ?")
      .get(deviceId, verifierId) as Row | undefined;
    return row && toConsent(row);
  }

  async consentsOf(deviceId: string): Promise<ConsentRecord[]> {
    const rows = this.#db.prepare("SELECT * FROM consents WHERE device_id = ? ORDER BY verifier_id").all(deviceId) as Row[];
    return rows.map(toConsent);
  }

  async devicesConsentingTo(verifierId: string): Promise<{ deviceId: string; since: number; invite: string | null }[]> {
    const rows = this.#db
      .prepare("SELECT device_id, time, invite FROM consents WHERE verifier_id = ? AND granted = 1 ORDER BY time DESC, device_id")
      .all(verifierId) as Row[];
    return rows.map((row) => ({ deviceId: str(row.device_id), since: num(row.time), invite: row.invite === null ? null : str(row.invite) }));
  }

  // ---- batches ----

  async appendCommitment(c: SignedCommitment, receivedAt: number): Promise<{ seq: number } | "overlaps" | "duplicate"> {
    return this.#transaction(() => {
      const device = this.#db.prepare("SELECT last_to FROM devices WHERE device_id = ?").get(c.deviceId) as Row | undefined;
      if (!device) throw new RangeError(`unknown device ${c.deviceId}`);
      if (device.last_to !== null && c.tFrom <= num(device.last_to)) return "overlaps";
      if (this.#db.prepare("SELECT 1 FROM commitments WHERE device_id = ? AND root = ?").get(c.deviceId, c.root)) {
        return "duplicate";
      }
      const seq = this.#nextSeq();
      this.#db
        .prepare(
          `INSERT INTO commitments (device_id, root, t_from, t_to, integrity, witness, signature, seq, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(c.deviceId, c.root, c.tFrom, c.tTo, JSON.stringify(c.integrity), c.witness, c.signature, seq, receivedAt);
      this.#db.prepare("UPDATE devices SET last_to = ? WHERE device_id = ?").run(c.tTo, c.deviceId);
      const { n } = this.#db.prepare("SELECT COUNT(*) AS n FROM commitments WHERE entry IS NULL").get() as Row;
      if (num(n) >= MOST_UNRECORDED) {
        this.#logEnded(receivedAt);
        this.#recordBatches(receivedAt);
      }
      return { seq };
    });
  }

  async commitment(deviceId: string, root: string): Promise<StoredCommitment | undefined> {
    const row = this.#db.prepare("SELECT * FROM commitments WHERE device_id = ? AND root = ?").get(deviceId, root) as Row | undefined;
    return row && toCommitment(row);
  }

  // The device's batches whose span shares at least one second with [from, to].
  async commitmentsOverlapping(deviceId: string, from: number, to: number): Promise<StoredCommitment[]> {
    const rows = this.#db
      .prepare("SELECT * FROM commitments WHERE device_id = ? AND t_from <= ? AND t_to >= ? ORDER BY seq")
      .all(deviceId, to, from) as Row[];
    return rows.map(toCommitment);
  }

  async batchesOf(deviceId: string): Promise<(StoredCommitment & { keptUntil: number })[]> {
    const rows = this.#db.prepare("SELECT * FROM commitments WHERE device_id = ? ORDER BY seq DESC").all(deviceId) as Row[];
    return rows.map((row) => ({ ...toCommitment(row), keptUntil: orNull(row.needed_until, num) ?? num(row.received_at) + this.#keeping().batches }));
  }

  // ---- questions ----

  async addQuery(q: Query, limit: { organisation: string; budget: number }, now: number): Promise<"ok" | "not-allowed" | "repeated" | "over-budget"> {
    return this.#transaction(() => {
      const { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd } = q;
      const details = { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd };
      if (this.#db.prepare("SELECT 1 FROM queries WHERE query_id = ?").get(queryId)) return "repeated";
      const consent = this.#db
        .prepare("SELECT 1 FROM consents WHERE device_id = ? AND verifier_id = ? AND granted = 1")
        .get(deviceId, verifierId);
      const times = this.#db
        .prepare(`SELECT ${COUNTED_AT} AS t FROM queries WHERE organisation = ? AND device_id = ? AND ${COUNTS}`)
        .all(limit.organisation, deviceId) as Row[];
      const spent = usageOf(times.map((row) => num(row.t)), limit.budget, now).used >= limit.budget;
      const reason = !consent ? "not-allowed" : spent ? "over-budget" : undefined;
      if (reason) {
        this.#log("refusal", now, { ...details, reason });
        return reason;
      }
      this.#db
        .prepare(
          `INSERT INTO queries (query_id, verifier_id, organisation, device_id, zone, side, parts, purpose, t_start, t_end, nonce, issued_at, expires_at, signature, seq, state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')`,
        )
        .run(queryId, verifierId, limit.organisation, deviceId, JSON.stringify(zone), side, parts, purpose, tStart, tEnd, `${q.nonce}`, q.issuedAt, q.expiresAt, q.signature, this.#nextSeq());
      this.#db.prepare("UPDATE queries SET asked_entry = ? WHERE query_id = ?").run(this.#log("question", now, details), queryId);
      return "ok";
    });
  }

  async questionTimes(organisation: string, now: number): Promise<Map<string, number[]>> {
    const rows = this.#db
      .prepare(`SELECT device_id, ${COUNTED_AT} AS t FROM queries WHERE organisation = ? AND ${COUNTS} AND t > ? ORDER BY t`)
      .all(organisation, now - BUDGET_SECONDS) as Row[];
    const times = new Map<string, number[]>();
    for (const row of rows) times.set(str(row.device_id), [...(times.get(str(row.device_id)) ?? []), num(row.t)]);
    return times;
  }

  async query(queryId: string): Promise<StoredQuery | undefined> {
    const row = this.#db.prepare(`${QUERIES} WHERE q.query_id = ?`).get(queryId) as Row | undefined;
    return row && toStoredQuery(row);
  }

  async queriesBy(verifierId: string, { limit = 200, before, from, to }: Page = {}): Promise<StoredQuery[]> {
    const tests: [string, number | undefined][] = [["q.seq < ?", before], ["q.t_end >= ?", from], ["q.t_start <= ?", to]];
    const asked = tests.filter((t): t is [string, number] => t[1] !== undefined);
    const rows = this.#db
      .prepare(`${QUERIES} WHERE q.verifier_id = ?${asked.map(([test]) => ` AND ${test}`).join("")} ORDER BY q.seq DESC LIMIT ?`)
      .all(verifierId, ...asked.map(([, value]) => value), limit) as Row[];
    return rows.map(toStoredQuery);
  }

  // All that are kept about a phone, newest first.
  async queriesAbout(deviceId: string): Promise<StoredQuery[]> {
    return (this.#db.prepare(`${QUERIES} WHERE q.device_id = ? ORDER BY q.seq DESC`).all(deviceId) as Row[]).map(toStoredQuery);
  }

  async pendingQueries(deviceId: string, now: number): Promise<StoredQuery[]> {
    const rows = this.#db
      .prepare(`${QUERIES} WHERE q.device_id = ? AND q.state = 'waiting' AND q.expires_at >= ? ORDER BY q.seq`)
      .all(deviceId, now) as Row[];
    return rows.map(toStoredQuery);
  }

  async closeQuery(queryId: string, u: QueryClose, now: number): Promise<boolean> {
    return this.#transaction(() => {
      const row = this.#db
        .prepare(
          `UPDATE queries SET state = ?, answered_at = ?, answered_zone = ?, refusal = ?, proofs = ?, assurance = ?, site = ?, edition = ?, logged = ?
           WHERE query_id = ? AND state = 'waiting' RETURNING verifier_id, device_id, expires_at`,
        )
        .get(
          u.state,
          u.quiet ? null : now,
          jsonOrNull(u.answeredZone),
          u.refusal ?? null,
          jsonOrNull(u.proofs),
          jsonOrNull(u.assurance),
          jsonOrNull(u.site),
          u.edition ?? null,
          u.quiet ? 0 : 1,
          queryId,
        ) as Row | undefined;
      if (!row) return false;
      if (u.quiet) return true;
      const deviceId = str(row.device_id);
      const restsOn = [...(u.proofs ?? []), u.assurance?.stepUp, u.assurance?.taintedBy, u.site];
      for (const batch of restsOn) {
        if (!batch) continue;
        this.#db
          .prepare("UPDATE commitments SET needed_until = MAX(COALESCE(needed_until, 0), ?) WHERE device_id = ? AND root = ?")
          .run(num(row.expires_at) + this.#keeping().answers, deviceId, batch.root);
      }
      const entry = this.#log("answer", now, {
        queryId,
        verifierId: str(row.verifier_id),
        deviceId,
        state: u.state,
        zoneId: u.answeredZone?.zoneId,
        reason: u.refusal,
        rating: u.assurance && { level: u.assurance.level, score: u.assurance.score },
        site: u.assurance?.site ?? undefined,
        roots: u.proofs?.map((p) => p.root),
      });
      this.#ended(queryId, entry);
      return true;
    });
  }

  #ended(queryId: string, entry: number): void {
    const q = this.#db.prepare("UPDATE queries SET ended_entry = ? WHERE query_id = ? RETURNING verifier_id, state").get(entry, queryId) as Row;
    const state = str(q.state) as QueryState;
    this.#tell(str(q.verifier_id), entry, "question.ended", { queryId, state: state === "waiting" ? "no-proof" : state });
  }

  // ---- webhooks ----

  // Write down what a verifier's own system is to be told of this entry, if it has a webhook.
  #tell<T extends HookEvent["type"]>(verifierId: string, entry: number, type: T, data: Extract<HookEvent, { type: T }>["data"]): void {
    if (!this.#db.prepare("SELECT 1 FROM hooks WHERE verifier_id = ? AND stopped_at IS NULL").get(verifierId)) return;
    const time = num((this.#db.prepare("SELECT time FROM audit WHERE seq = ?").get(entry) as Row).time);
    this.#db
      .prepare("INSERT INTO deliveries (delivery_id, verifier_id, body, made_at, next_at) VALUES (?, ?, ?, ?, ?)")
      .run(newHookId(), verifierId, JSON.stringify({ type, timestamp: isoTime(time), data }), time, time);
  }

  async setHook({ verifierId, url, secret }: { verifierId: string; url: string; secret: string }, now: number): Promise<void> {
    this.#db
      .prepare(
        `INSERT INTO hooks (verifier_id, url, secret, made_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (verifier_id) DO UPDATE SET url = excluded.url, secret = excluded.secret, made_at = excluded.made_at,
           last_at = NULL, last_result = NULL, failing_since = NULL, stopped_at = NULL`,
      )
      .run(verifierId, url, secret, now);
  }

  async removeHook(verifierId: string): Promise<boolean> {
    return Number(this.#db.prepare("DELETE FROM hooks WHERE verifier_id = ?").run(verifierId).changes) === 1;
  }

  async hook(verifierId: string): Promise<Hook | undefined> {
    const row = this.#db
      .prepare("SELECT h.*, (SELECT COUNT(*) FROM deliveries d WHERE d.verifier_id = h.verifier_id) AS waiting FROM hooks h WHERE h.verifier_id = ?")
      .get(verifierId) as Row | undefined;
    return (
      row && {
        verifierId,
        url: str(row.url),
        secret: str(row.secret),
        madeAt: num(row.made_at),
        lastAt: orNull(row.last_at, num),
        lastResult: orNull(row.last_result, str),
        failingSince: orNull(row.failing_since, num),
        stoppedAt: orNull(row.stopped_at, num),
        waiting: num(row.waiting),
      }
    );
  }

  async hooksDue(now: number): Promise<string[]> {
    const rows = this.#db.prepare("SELECT verifier_id FROM deliveries WHERE next_at <= ? GROUP BY verifier_id ORDER BY MIN(next_at)").all(now) as Row[];
    return rows.map((row) => str(row.verifier_id));
  }

  async messagesDue(verifierId: string, now: number, limit: number): Promise<Message[]> {
    const rows = this.#db
      .prepare(
        `SELECT d.delivery_id, d.body, d.tries, h.url, h.secret FROM deliveries d JOIN hooks h ON h.verifier_id = d.verifier_id
         WHERE d.verifier_id = ? AND d.next_at <= ? ORDER BY d.next_at, d.rowid LIMIT ?`,
      )
      .all(verifierId, now, limit) as Row[];
    return rows.map((row) => ({ id: str(row.delivery_id), verifierId, url: str(row.url), secret: str(row.secret), body: str(row.body), tries: num(row.tries) }));
  }

  async messageTried({ id, verifierId, secret }: Message, now: number, { result, worked, nextAt, stop }: Tried): Promise<void> {
    this.#transaction(() => {
      const hook = this.#db.prepare("SELECT failing_since, stopped_at FROM hooks WHERE verifier_id = ? AND secret = ?").get(verifierId, secret) as Row | undefined;
      if (!hook) return;
      const wasFailing = orNull(hook.failing_since, num);
      const failingSince = worked ? null : (wasFailing ?? now);
      let stoppedAt = worked ? null : orNull(hook.stopped_at, num);
      if (worked || nextAt === null) this.#db.prepare("DELETE FROM deliveries WHERE delivery_id = ?").run(id);
      else this.#db.prepare("UPDATE deliveries SET tries = tries + 1, next_at = ? WHERE delivery_id = ?").run(nextAt, id);
      if (worked && wasFailing !== null) this.#db.prepare("UPDATE deliveries SET next_at = ? WHERE verifier_id = ? AND next_at > ?").run(now, verifierId, now);
      if (!worked && (stop === "now" || (nextAt === null && now - failingSince! >= stop.after))) {
        stoppedAt = now;
        this.#db.prepare("DELETE FROM deliveries WHERE verifier_id = ?").run(verifierId);
      }
      this.#db
        .prepare("UPDATE hooks SET last_at = ?, last_result = ?, failing_since = ?, stopped_at = ? WHERE verifier_id = ?")
        .run(now, result, failingSince, stoppedAt, verifierId);
    });
  }

  // ---- anonymous headcounts ----

  async setMember({ deviceId, member, time }: { deviceId: string; member: string | null; time: number }): Promise<"ok" | "stale"> {
    const result = this.#db
      .prepare(
        `INSERT INTO members (device_id, member, time) VALUES (?, ?, ?)
         ON CONFLICT (device_id) DO UPDATE SET member = excluded.member, time = excluded.time WHERE excluded.time > members.time`,
      )
      .run(deviceId, member, time);
    return Number(result.changes) === 1 ? "ok" : "stale";
  }

  async member(deviceId: string): Promise<string | null> {
    const row = this.#db.prepare("SELECT member FROM members WHERE device_id = ?").get(deviceId) as Row | undefined;
    return row ? orNull(row.member, str) : null;
  }

  async membersConsentingTo(verifierId: string): Promise<{ deviceId: string; member: string }[]> {
    const rows = this.#db
      .prepare(
        `SELECT m.device_id, m.member FROM members m JOIN consents c ON c.device_id = m.device_id
         WHERE c.verifier_id = ? AND c.granted = 1 AND m.member IS NOT NULL ORDER BY m.device_id`,
      )
      .all(verifierId) as Row[];
    return rows.map((row) => ({ deviceId: str(row.device_id), member: str(row.member) }));
  }

  async addHeadcount(h: NewHeadcount, budget: number, now: number): Promise<"ok" | "repeated" | "over-budget"> {
    return this.#transaction(() => {
      const { headcountId, verifierId, zone, purpose, tStart, tEnd, phones, entriesRoot } = h;
      if (this.#db.prepare("SELECT 1 FROM headcounts WHERE headcount_id = ?").get(headcountId)) return "repeated";
      const details = { headcountId, verifierId, zone, purpose, tStart, tEnd };
      if (usageOf(this.#headcountTimes(h.organisation, now), budget, now).used >= budget) {
        this.#log("refusal", now, { ...details, reason: "over-budget" });
        return "over-budget";
      }
      this.#db
        .prepare(
          `INSERT INTO headcounts (headcount_id, verifier_id, organisation, zone, purpose, t_start, t_end, issued_at, closes_at, signature, edition, phones, entries, entries_root)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(headcountId, verifierId, h.organisation, JSON.stringify(zone), purpose, tStart, tEnd, h.issuedAt, h.closesAt, h.signature, h.edition, phones, JSON.stringify(h.entries), entriesRoot);
      this.#log("headcount", now, { ...details, phones, entriesRoot });
      return "ok";
    });
  }

  async headcountTimes(organisation: string, now: number): Promise<number[]> {
    return this.#headcountTimes(organisation, now);
  }

  #headcountTimes(organisation: string, now: number): number[] {
    const rows = this.#db
      .prepare("SELECT issued_at FROM headcounts WHERE organisation = ? AND issued_at > ? ORDER BY issued_at")
      .all(organisation, now - BUDGET_SECONDS) as Row[];
    return rows.map((row) => num(row.issued_at));
  }

  async headcount(headcountId: string): Promise<StoredHeadcount | undefined> {
    const row = this.#db.prepare("SELECT * FROM headcounts WHERE headcount_id = ?").get(headcountId) as Row | undefined;
    return row && toHeadcount(row);
  }

  // The latest 50 headcounts this verifier asked for, newest first.
  async headcountsBy(verifierId: string): Promise<StoredHeadcount[]> {
    const rows = this.#db
      .prepare("SELECT * FROM headcounts WHERE verifier_id = ? ORDER BY issued_at DESC, headcount_id LIMIT 50")
      .all(verifierId) as Row[];
    return rows.map(toHeadcount);
  }

  async openHeadcounts(deviceId: string, now: number): Promise<StoredHeadcount[]> {
    const rows = this.#db
      .prepare(
        `SELECT h.headcount_id, h.verifier_id, h.organisation, h.zone, h.purpose, h.t_start, h.t_end, h.issued_at, h.closes_at, h.signature, h.edition, h.phones, h.entries_root, h.closed, h.shown
         FROM headcounts h JOIN consents c ON c.verifier_id = h.verifier_id -- without the long list of entries
         WHERE c.device_id = ? AND c.granted = 1 AND h.closed = 0 AND h.closes_at >= ? ORDER BY h.issued_at, h.headcount_id`,
      )
      .all(deviceId, now) as Row[];
    return rows.map(toHeadcount);
  }

  async entries(headcountId: string): Promise<string[] | undefined> {
    const row = this.#db.prepare("SELECT entries FROM headcounts WHERE headcount_id = ? AND closed = 0").get(headcountId) as Row | undefined;
    return row && json<string[]>(row.entries);
  }

  async addMark(headcountId: string, { nullifier, proof }: Mark): Promise<boolean> {
    return this.#transaction(() => {
      if (!this.#db.prepare("SELECT 1 FROM headcounts WHERE headcount_id = ? AND closed = 0").get(headcountId)) return false;
      this.#db.prepare("INSERT OR IGNORE INTO marks (headcount_id, nullifier, proof) VALUES (?, ?, ?)").run(headcountId, nullifier, JSON.stringify(proof));
      return true;
    });
  }

  async marks(headcountId: string): Promise<Mark[]> {
    const rows = this.#db.prepare("SELECT nullifier, proof FROM marks WHERE headcount_id = ? ORDER BY nullifier").all(headcountId) as Row[];
    return rows.map((row) => ({ nullifier: str(row.nullifier), proof: json<Mark["proof"]>(row.proof) }));
  }

  // ---- the audit log ----

  async settle(now: number): Promise<void> {
    this.#transaction(() => {
      this.#logEnded(now);
      if (now < this.#cleanAt) return;
      this.#deleteOld(now);
      this.#cleanAt = now + CLEAN_EVERY;
    });
  }

  // What has been kept long enough (keeping.ts). The log's entries stay for good, but
  // after that time they no longer say which phone they are about.
  #deleteOld(now: number): void {
    const { batches, answers } = this.#keeping();
    const run = (sql: string, ...values: number[]) => this.#db.prepare(sql).run(...values);
    run("DELETE FROM queries WHERE logged = 1 AND expires_at < ?", now - answers);
    run("DELETE FROM commitments WHERE COALESCE(needed_until, received_at + ?) < ?", batches, now);
    run("DELETE FROM marks WHERE headcount_id IN (SELECT headcount_id FROM headcounts WHERE closed = 1 AND closes_at < ?)", now - answers);
    run("DELETE FROM headcounts WHERE closed = 1 AND closes_at < ?", now - answers);
    run("UPDATE audit SET device_id = NULL, salt = NULL WHERE device_id IS NOT NULL AND time < ?", now - answers);
    run(
      `DELETE FROM devices WHERE erased_at < ?
       AND device_id NOT IN (SELECT device_id FROM queries) AND device_id NOT IN (SELECT device_id FROM commitments)`,
      now - batches,
    );
  }

  async audit(after = 0, limit = 1000): Promise<AuditEntry[]> {
    return (this.#db.prepare("SELECT * FROM audit WHERE seq > ? ORDER BY seq LIMIT ?").all(after, limit) as Row[]).map(toAuditEntry);
  }

  async auditOf(verifierId: string): Promise<AuditEntry[]> {
    return (this.#db.prepare("SELECT * FROM audit WHERE verifier_id = ? ORDER BY seq DESC LIMIT ?").all(verifierId, OWN_ENTRIES) as Row[]).map(toAuditEntry);
  }

  async auditAbout(deviceId: string, limit = -1): Promise<AuditEntry[]> {
    return (this.#db.prepare("SELECT * FROM audit WHERE device_id = ? ORDER BY seq DESC LIMIT ?").all(deviceId, limit) as Row[]).map(toAuditEntry);
  }

  async auditEntry(seq: number): Promise<AuditEntry | undefined> {
    const row = this.#db.prepare("SELECT * FROM audit WHERE seq = ?").get(seq) as Row | undefined;
    return row && toAuditEntry(row);
  }

  async lastEntryOf(verifierId: string): Promise<number> {
    const row = this.#db.prepare("SELECT MAX(seq) AS last FROM audit WHERE verifier_id = ?").get(verifierId) as Row;
    return orNull(row.last, num) ?? 0;
  }

  // Write down that something happened now, after whatever has run out before now, and after
  // the batches that have come. The number of the entry comes back.
  #log(type: AuditType, now: number, details: Details): number {
    this.#logEnded(now);
    this.#recordBatches(now);
    return this.#append(type, now, details);
  }

  // Put the batches that aren't on record yet in an entry of their own: the root of a tree
  // over them. Each keeps its place, so that it can be shown to be there.
  #recordBatches(now: number): void {
    const rows = this.#db.prepare("SELECT * FROM commitments WHERE entry IS NULL ORDER BY seq").all() as Row[];
    if (rows.length === 0) return;
    const tree = treeOver(rows.map((row) => leafOf(textHash(batchText(toCommitment(row)))).toString("base64url")));
    const entry = this.#append("batches", now, { count: rows.length, root: tree.root });
    const placed = this.#db.prepare("UPDATE commitments SET entry = ?, place = ? WHERE device_id = ? AND root = ?");
    for (const [index, row] of rows.entries()) {
      placed.run(entry, JSON.stringify({ index, path: inclusionPath(tree.nodes, index, rows.length) }), row.device_id, row.root);
    }
  }

  // The questions and headcounts that ran out before now, each at the time it did.
  #logEnded(now: number): void {
    const questions = this.#db
      .prepare("SELECT query_id, verifier_id, device_id, expires_at AS ended FROM queries WHERE logged = 0 AND expires_at < ? ORDER BY expires_at, seq")
      .all(now) as Row[];
    const headcounts = this.#db
      .prepare("SELECT headcount_id, verifier_id, phones, closes_at AS ended FROM headcounts WHERE closed = 0 AND closes_at < ? ORDER BY closes_at, headcount_id")
      .all(now) as Row[];
    for (const row of [...questions, ...headcounts].sort((a, b) => num(a.ended) - num(b.ended))) {
      if ("query_id" in row) this.#endQuestion(row);
      else this.#closeHeadcount(row);
    }
  }

  // One that got a quiet "no proof" and one that got no answer at all read the same.
  #endQuestion(row: Row): void {
    this.#db.prepare("UPDATE queries SET logged = 1 WHERE query_id = ?").run(row.query_id);
    const [queryId, verifierId, deviceId] = [str(row.query_id), str(row.verifier_id), str(row.device_id)];
    this.#ended(queryId, this.#append("answer", num(row.ended), { queryId, verifierId, deviceId, state: "no-proof" }));
  }

  // Work out what may be shown, and delete the marks beyond it, so that the exact number is
  // gone for good. Which marks stay is chance: their order has nothing to do with the phones.
  #closeHeadcount(row: Row): void {
    const id = str(row.headcount_id);
    const { n } = this.#db.prepare("SELECT COUNT(*) AS n FROM marks WHERE headcount_id = ?").get(id) as Row;
    const count = shownCount(num(n), num(row.phones));
    this.#db
      .prepare("DELETE FROM marks WHERE headcount_id = ?1 AND nullifier NOT IN (SELECT nullifier FROM marks WHERE headcount_id = ?1 ORDER BY nullifier LIMIT ?2)")
      .run(id, count ?? 0);
    this.#db.prepare("UPDATE headcounts SET closed = 1, shown = ?, entries = NULL WHERE headcount_id = ?").run(count, id);
    const entry = this.#append("counted", num(row.ended), { headcountId: id, verifierId: str(row.verifier_id), count });
    this.#tell(str(row.verifier_id), entry, "headcount.closed", { headcountId: id, count });
  }

  // Append an entry, chained to the one before. Only called inside a transaction. A phone's
  // id is written beside it; the entry itself gets a salted hash.
  #append(type: AuditType, time: number, { deviceId, ...rest }: Details): number {
    const last = this.#db.prepare("SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1").get() as Row | undefined;
    const head = last ? { seq: num(last.seq), hash: str(last.hash) } : NO_HEAD;
    const salt = deviceId === undefined ? null : newSalt();
    const details = JSON.stringify(deviceId === undefined ? rest : { ...rest, phone: textHash(phoneText({ deviceId, salt: salt! })) });
    const entry = { seq: head.seq + 1, time, type, details, prevHash: head.hash };
    const hash = textHash(auditText(entry));
    this.#db
      .prepare("INSERT INTO audit (seq, time, type, details, prev_hash, hash, verifier_id, device_id, salt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(entry.seq, time, type, details, entry.prevHash, hash, rest.verifierId ?? null, deviceId ?? null, salt);
    this.#grow(entry.seq, hash);
    return entry.seq;
  }

  // ---- the hash tree over the log ----

  readonly #nodes: Nodes = (level, place) => (this.#node.get(level, place) as { hash: Uint8Array }).hash;

  // Add an entry's leaf, and every subtree it makes whole.
  #grow(seq: number, entryHash: string, nodes = this.#nodes): void {
    const add = this.#db.prepare("INSERT INTO log_nodes (level, place, hash) VALUES (?, ?, ?)");
    let [level, place, hash] = [0, seq - 1, leafOf(entryHash) as Uint8Array];
    add.run(level, place, hash);
    while (place % 2 === 1) {
      hash = nodeOf(nodes(level, place - 1), hash);
      [level, place] = [level + 1, (place - 1) / 2];
      add.run(level, place, hash);
    }
  }

  // For a database from before the log had a tree, or the rules any say in how long things are
  // kept. The answers it holds keep what they rest on.
  #treeForOldLog(): void {
    const node = this.#db.prepare("SELECT hash FROM log_nodes WHERE level = ? AND place = ?");
    const nodes: Nodes = (level, place) => (node.get(level, place) as { hash: Uint8Array }).hash;
    for (const row of this.#db.prepare("SELECT seq, hash FROM audit ORDER BY seq").all() as Row[]) this.#grow(num(row.seq), str(row.hash), nodes);
    this.#db.exec(`
      UPDATE commitments SET needed_until = (
        SELECT MAX(q.expires_at) + ${keepingFor().answers} FROM queries q WHERE q.device_id = commitments.device_id
        AND instr(COALESCE(q.proofs, '') || COALESCE(q.assurance, '') || COALESCE(q.site, ''), '"root":"' || commitments.root || '"') > 0
      )`);
  }

  async figures(now: number): Promise<Record<string, number>> {
    const one = (sql: string, ...values: number[]) => num((this.#db.prepare(sql).get(...values) as Row).n);
    return {
      phones: one("SELECT COUNT(*) AS n FROM devices WHERE erased_at IS NULL"),
      verifiers: one("SELECT COUNT(*) AS n FROM verifiers"),
      questions_waiting: one("SELECT COUNT(*) AS n FROM queries WHERE logged = 0 AND expires_at >= ? AND state = 'waiting'", now),
      webhooks_waiting: one("SELECT COUNT(*) AS n FROM deliveries"),
      log_entries: one("SELECT COALESCE(MAX(seq), 0) AS n FROM audit"),
      database_bytes: one("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()"),
    };
  }

  async logKey(): Promise<LogKey> {
    const row = this.#db.prepare("SELECT public_key, private_key FROM log_key").get() as Row | undefined;
    if (row) return { publicKey: str(row.public_key), privateKey: str(row.private_key) };
    const key = makeLogKey();
    this.#db.prepare("INSERT INTO log_key (id, public_key, private_key) VALUES (1, ?, ?)").run(key.publicKey, key.privateKey);
    return key;
  }

  async logTree(): Promise<Tree> {
    const row = this.#db.prepare("SELECT COALESCE(MAX(seq), 0) AS size FROM audit").get() as Row;
    return { size: num(row.size), root: rootOf(this.#nodes, num(row.size)) };
  }

  async logGrowth(from: number, to: number): Promise<string[]> {
    return growthPath(this.#nodes, from, to);
  }

  async logPath(seq: number, size: number): Promise<string[]> {
    return inclusionPath(this.#nodes, seq - 1, size);
  }

  async placeOf(deviceId: string, root: string): Promise<{ entry: number; index: number; path: string[] } | undefined> {
    const row = this.#db.prepare("SELECT entry, place FROM commitments WHERE device_id = ? AND root = ? AND entry > 0").get(deviceId, root) as Row | undefined;
    return row && { entry: num(row.entry), ...json<{ index: number; path: string[] }>(row.place) };
  }

  #nextSeq(): number {
    const row = this.#db.prepare("UPDATE counter SET n = n + 1 WHERE id = 1 RETURNING n").get() as Row;
    return num(row.n);
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}
