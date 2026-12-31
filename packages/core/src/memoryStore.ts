// The server's data in memory, for a server that runs inside a web page: the same rules as
// the SQLite store (store.ts), checked against it in test/memory-store.test.ts. All of it is
// one plain value, so a page can put it away whole and take it out again. Nothing can be
// sent to other systems from here, so there are no webhooks.
//
// Each change is made in one go, without waiting for anything half-way, so none is ever
// seen half done.

import { auditText, NO_HEAD, phoneText, type AuditEntry, type AuditType } from "./audit.ts";
import { toBase64url } from "./bytes.ts";
import type { SignedCommitment } from "./commitment.ts";
import type { Tree } from "./hashTree.ts";
import { shownCount, type Mark } from "./headcount.ts";
import { keepingFor, type Keeping } from "./keeping.ts";
import { batchText, OWN_ENTRIES } from "./log.ts";
import { growthPath, inclusionPath, leafOf, makeLogKey, newSalt, nodeOf, rootOf, textHash, treeOver, type LogKey, type Nodes } from "./logbook.ts";
import type { Query } from "./protocol.ts";
import { BUDGET_SECONDS, usageOf, type SignedRegistry } from "./registry.ts";
import {
  CLEAN_EVERY,
  MOST_UNRECORDED,
  type ConsentRecord,
  type Device,
  type Erased,
  type Hook,
  type Message,
  type NewHeadcount,
  type NewVerifier,
  type Page,
  type QueryClose,
  type Store,
  type StoredCommitment,
  type StoredHeadcount,
  type StoredQuery,
  type Verifier,
} from "./storeTypes.ts";

type Place = { index: number; path: string[] };
type Batch = { c: StoredCommitment; entry: number | null; place: Place | null; neededUntil: number | null };
type Asked = Omit<StoredQuery, "asked"> & { askedEntry: number; logged: boolean };
type Count = StoredHeadcount & { entries: string[] | null };
type Entry = Omit<AuditEntry, "phone"> & { verifierId: string | null; deviceId: string | null; salt: string | null };

export type StoreData = {
  form: 1;
  counter: number;
  authorizer: string | undefined;
  setupCode: { hash: string; expiresAt: number } | undefined;
  registries: { registry: SignedRegistry; authorizer: string }[];
  devices: Map<string, { publicKey: string; lastTo: number | null; erasedAt: number | null }>;
  verifiers: Map<string, Verifier & { tokenHash: string }>;
  consents: Map<string, ConsentRecord>;
  batches: Map<string, Batch[]>; // by phone, oldest first
  queries: Map<string, Asked>; // in the order they were asked
  members: Map<string, { member: string | null; time: number }>;
  headcounts: Map<string, Count>;
  marks: Map<string, Map<string, Mark["proof"]>>;
  audit: Entry[];
  nodes: Uint8Array[][]; // the tree over the log: by level, then place
  logKey: LogKey | undefined;
  cleanAt: number;
};

export const newStoreData = (): StoreData => ({
  form: 1,
  counter: 0,
  authorizer: undefined,
  setupCode: undefined,
  registries: [],
  devices: new Map(),
  verifiers: new Map(),
  consents: new Map(),
  batches: new Map(),
  queries: new Map(),
  members: new Map(),
  headcounts: new Map(),
  marks: new Map(),
  audit: [],
  nodes: [],
  logKey: undefined,
  cleanAt: 0,
});

type Details = { verifierId?: string; deviceId?: string } & Record<string, unknown>;

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T; // as the database would give it back
const between = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const pair = (deviceId: string, verifierId: string) => `${deviceId} ${verifierId}`;
const countedAt = (q: Asked) => q.answeredAt ?? q.expiresAt; // see COUNTED_AT in store.ts
const counts = (q: Asked) => q.refusal !== "over-budget";

export class MemoryStore implements Store {
  data: StoreData;
  changes = 0; // goes up with every change, so that whoever puts the data away knows when to

  constructor(data: StoreData = newStoreData()) {
    this.data = data;
  }

  // ---- devices ----

  async addDevice({ deviceId, publicKey }: { deviceId: string; publicKey: string }): Promise<void> {
    if (this.data.devices.has(deviceId)) return;
    this.data.devices.set(deviceId, { publicKey, lastTo: null, erasedAt: null });
    this.changes += 1;
  }

  async device(deviceId: string): Promise<Device | undefined> {
    const d = this.data.devices.get(deviceId);
    return d && d.erasedAt === null ? { deviceId, publicKey: d.publicKey, lastTo: d.lastTo } : undefined;
  }

  async keyOf(deviceId: string): Promise<string | undefined> {
    return this.data.devices.get(deviceId)?.publicKey;
  }

  async eraseDevice(deviceId: string, now: number): Promise<Erased | undefined> {
    const device = this.data.devices.get(deviceId);
    if (!device) return undefined;
    this.changes += 1;
    this.#logEnded(now);
    const about = [...this.data.queries.values()].filter((q) => q.deviceId === deviceId);
    for (const q of about) {
      if (q.logged) continue;
      Object.assign(q, { state: "no-proof", answeredAt: now, logged: true });
      q.ended = this.#append("answer", now, { queryId: q.queryId, verifierId: q.verifierId, deviceId, state: "no-proof" });
    }
    let permissions = 0;
    for (const [key, c] of this.data.consents) if (c.deviceId === deviceId && this.data.consents.delete(key)) permissions += 1;
    const had = this.#batches(deviceId);
    const kept = had.filter((b) => b.neededUntil !== null);
    this.#setBatches(deviceId, kept);
    this.data.members.delete(deviceId);
    const batches = had.length - kept.length;
    const until = about.length > 0 ? Math.max(...about.map((q) => q.expiresAt)) + this.#keeping().answers : null;
    if (device.erasedAt === null) {
      this.#append("erasure", now, { deviceId, permissions, batches, answers: about.length });
      device.erasedAt = now;
    }
    for (const e of this.data.audit) if (e.deviceId === deviceId) e.deviceId = e.salt = null;
    return { permissions, batches, answers: about.length, until };
  }

  // ---- verifiers ----

  async addVerifier(v: NewVerifier, tokenHash: string): Promise<boolean> {
    if (this.data.verifiers.has(v.verifierId)) return false;
    const { verifierId, name, organisation, createdAt } = v;
    this.data.verifiers.set(verifierId, { verifierId, name, organisation, createdAt, publicKey: null, keyAt: null, closedAt: null, tokenHash });
    this.changes += 1;
    return true;
  }

  #change(verifierId: string, change: (v: Verifier & { tokenHash: string }) => void): boolean {
    const v = this.data.verifiers.get(verifierId);
    if (!v) return false;
    change(v);
    this.changes += 1;
    return true;
  }

  async setToken(verifierId: string, tokenHash: string): Promise<boolean> {
    return this.#change(verifierId, (v) => Object.assign(v, { tokenHash, closedAt: null }));
  }

  async closeVerifier(verifierId: string, now: number): Promise<boolean> {
    return this.#change(verifierId, (v) => (v.closedAt ??= now));
  }

  async setVerifierKey(verifierId: string, publicKey: string, now: number): Promise<boolean> {
    return this.#change(verifierId, (v) => Object.assign(v, { publicKey, keyAt: now }));
  }

  async verifier(verifierId: string): Promise<Verifier | undefined> {
    return shown(this.data.verifiers.get(verifierId));
  }

  async verifierByTokenHash(tokenHash: string): Promise<Verifier | undefined> {
    return shown([...this.data.verifiers.values()].find((v) => v.tokenHash === tokenHash && v.closedAt === null));
  }

  async verifiers(): Promise<Verifier[]> {
    return [...this.data.verifiers.values()].sort((a, b) => between(a.name, b.name) || between(a.verifierId, b.verifierId)).map((v) => shown(v)!);
  }

  // ---- the authorizer and its registry ----

  async setSetupCode(hash: string, expiresAt: number): Promise<void> {
    this.data.setupCode = { hash, expiresAt };
    this.changes += 1;
  }

  async claimAuthorizer(codeHash: string | undefined, publicKey: string, now: number): Promise<boolean> {
    if (codeHash !== undefined) {
      const code = this.data.setupCode;
      if (!code || code.hash !== codeHash || code.expiresAt < now) return false;
      this.data.setupCode = undefined;
    }
    this.data.authorizer = publicKey;
    this.#log("authorizer", now, { publicKey });
    return true;
  }

  async authorizer(): Promise<string | undefined> {
    return this.data.authorizer;
  }

  async publishRegistry(r: SignedRegistry, authorizer: string, now: number): Promise<boolean> {
    if (r.version !== this.data.registries.length + 1) return false;
    const longer = keepingFor(r.policy).answers - this.#keeping().answers;
    this.data.registries.push({ registry: copy(r), authorizer });
    if (longer !== 0) for (const batches of this.data.batches.values()) for (const b of batches) if (b.neededUntil !== null) b.neededUntil += longer;
    if (longer < 0) this.data.cleanAt = 0;
    this.#log("registry", now, { version: r.version, zones: r.zones.length, verifiers: r.verifiers.length, signature: r.signature });
    return true;
  }

  async keeping(): Promise<Keeping> {
    return this.#keeping();
  }

  #keeping = (): Keeping => keepingFor(this.data.registries.at(-1)?.registry.policy);

  async registry(version?: number): Promise<{ registry: SignedRegistry; authorizer: string } | undefined> {
    const found = this.data.registries.at(version === undefined ? -1 : version - 1);
    return version !== undefined && version < 1 ? undefined : found && copy(found);
  }

  // ---- consent ----

  async setConsent(c: ConsentRecord, now: number): Promise<"ok" | "stale"> {
    const { deviceId, verifierId, granted, time, signature } = c;
    const current = this.data.consents.get(pair(deviceId, verifierId));
    if (current && time <= current.time) return "stale";
    const invite = !current ? c.invite : granted ? (c.invite ?? current.invite) : undefined;
    this.data.consents.set(pair(deviceId, verifierId), { deviceId, verifierId, granted, time, signature, ...(invite !== undefined && { invite }) });
    const closed = granted ? [] : [...this.data.queries.values()].filter((q) => q.deviceId === deviceId && q.verifierId === verifierId && q.state === "waiting");
    for (const q of closed) Object.assign(q, { state: "no-proof", answeredAt: now, logged: true });
    const entry = this.#log("consent", now, {
      verifierId,
      deviceId,
      action: granted ? "grant" : "revoke",
      time,
      signed: textHash(signature),
      closed: closed.length > 0 ? closed.map((q) => q.queryId) : undefined,
    });
    for (const q of closed) q.ended = entry;
    return "ok";
  }

  async consent(deviceId: string, verifierId: string): Promise<ConsentRecord | undefined> {
    const c = this.data.consents.get(pair(deviceId, verifierId));
    return c && { ...c };
  }

  async consentsOf(deviceId: string): Promise<ConsentRecord[]> {
    const those = [...this.data.consents.values()].filter((c) => c.deviceId === deviceId);
    return those.sort((a, b) => between(a.verifierId, b.verifierId)).map((c) => ({ ...c }));
  }

  async devicesConsentingTo(verifierId: string): Promise<{ deviceId: string; since: number; invite: string | null }[]> {
    return [...this.data.consents.values()]
      .filter((c) => c.verifierId === verifierId && c.granted)
      .sort((a, b) => b.time - a.time || between(a.deviceId, b.deviceId))
      .map((c) => ({ deviceId: c.deviceId, since: c.time, invite: c.invite ?? null }));
  }

  // ---- batches ----

  #batches = (deviceId: string): Batch[] => this.data.batches.get(deviceId) ?? [];
  #setBatches = (deviceId: string, batches: Batch[]) => (batches.length > 0 ? this.data.batches.set(deviceId, batches) : this.data.batches.delete(deviceId));
  #unrecorded = (): Batch[] =>
    [...this.data.batches.values()].flatMap((all) => all.filter((b) => b.entry === null)).sort((a, b) => a.c.seq - b.c.seq);

  async appendCommitment(c: SignedCommitment, receivedAt: number): Promise<{ seq: number } | "overlaps" | "duplicate"> {
    const device = this.data.devices.get(c.deviceId);
    if (!device) throw new RangeError(`unknown device ${c.deviceId}`);
    if (device.lastTo !== null && c.tFrom <= device.lastTo) return "overlaps";
    const had = this.#batches(c.deviceId);
    if (had.some((b) => b.c.root === c.root)) return "duplicate";
    const { deviceId, root, tFrom, tTo, integrity, witness, signature } = c;
    const seq = (this.data.counter += 1);
    const kept = copy({ deviceId, root, tFrom, tTo, integrity, witness, signature, seq, receivedAt });
    this.#setBatches(deviceId, [...had, { c: kept, entry: null, place: null, neededUntil: null }]);
    device.lastTo = tTo;
    this.changes += 1;
    if (this.#unrecorded().length >= MOST_UNRECORDED) {
      this.#logEnded(receivedAt);
      this.#recordBatches(receivedAt);
    }
    return { seq };
  }

  async commitment(deviceId: string, root: string): Promise<StoredCommitment | undefined> {
    const found = this.#batches(deviceId).find((b) => b.c.root === root);
    return found && copy(found.c);
  }

  async commitmentsOverlapping(deviceId: string, from: number, to: number): Promise<StoredCommitment[]> {
    return this.#batches(deviceId).filter((b) => b.c.tFrom <= to && b.c.tTo >= from).map((b) => copy(b.c));
  }

  async batchesOf(deviceId: string): Promise<(StoredCommitment & { keptUntil: number })[]> {
    return this.#batches(deviceId).map((b) => ({ ...copy(b.c), keptUntil: b.neededUntil ?? b.c.receivedAt + this.#keeping().batches })).reverse();
  }

  // ---- questions ----

  async addQuery(q: Query, limit: { organisation: string; budget: number }, now: number): Promise<"ok" | "not-allowed" | "repeated" | "over-budget"> {
    const { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, nonce, issuedAt, expiresAt, signature } = q;
    const details = { queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd };
    if (this.data.queries.has(queryId)) return "repeated";
    const times = [...this.data.queries.values()].filter((o) => o.organisation === limit.organisation && o.deviceId === deviceId && counts(o)).map(countedAt);
    const allowed = this.data.consents.get(pair(deviceId, verifierId))?.granted;
    const reason = !allowed ? "not-allowed" : usageOf(times, limit.budget, now).used >= limit.budget ? "over-budget" : undefined;
    if (reason) {
      this.#log("refusal", now, { ...details, reason });
      return reason;
    }
    const seq = (this.data.counter += 1);
    const asked: Asked = {
      ...copy({ queryId, verifierId, deviceId, zone, side, parts, purpose, tStart, tEnd, issuedAt, expiresAt, signature }),
      nonce,
      organisation: limit.organisation,
      seq,
      state: "waiting",
      answeredAt: null,
      answeredZone: null,
      refusal: null,
      proofs: null,
      assurance: null,
      site: null,
      edition: null,
      ended: null,
      askedEntry: 0,
      logged: false,
    };
    asked.askedEntry = this.#log("question", now, details);
    this.data.queries.set(queryId, asked);
    return "ok";
  }

  async questionTimes(organisation: string, now: number): Promise<Map<string, number[]>> {
    const times = new Map<string, number[]>();
    const those = [...this.data.queries.values()].filter((q) => q.organisation === organisation && counts(q) && countedAt(q) > now - BUDGET_SECONDS);
    for (const q of those.sort((a, b) => countedAt(a) - countedAt(b))) times.set(q.deviceId, [...(times.get(q.deviceId) ?? []), countedAt(q)]);
    return times;
  }

  #view = ({ askedEntry, logged: _, nonce, ...rest }: Asked): StoredQuery => ({
    ...copy(rest),
    nonce,
    asked: { seq: askedEntry, hash: this.data.audit[askedEntry - 1].hash },
  });

  async query(queryId: string): Promise<StoredQuery | undefined> {
    const q = this.data.queries.get(queryId);
    return q && this.#view(q);
  }

  // Those that pass, newest first.
  #newest(which: (q: Asked) => boolean, limit = Infinity): StoredQuery[] {
    return [...this.data.queries.values()].filter(which).reverse().slice(0, limit).map(this.#view);
  }

  async queriesBy(verifierId: string, { limit = 200, before = Infinity, from = -Infinity, to = Infinity }: Page = {}): Promise<StoredQuery[]> {
    return this.#newest((q) => q.verifierId === verifierId && q.seq < before && q.tEnd >= from && q.tStart <= to, limit);
  }

  async queriesAbout(deviceId: string): Promise<StoredQuery[]> {
    return this.#newest((q) => q.deviceId === deviceId);
  }

  async pendingQueries(deviceId: string, now: number): Promise<StoredQuery[]> {
    return this.#newest((q) => q.deviceId === deviceId && q.state === "waiting" && q.expiresAt >= now).reverse();
  }

  async closeQuery(queryId: string, u: QueryClose, now: number): Promise<boolean> {
    const q = this.data.queries.get(queryId);
    if (!q || q.state !== "waiting") return false;
    const { answeredZone = null, proofs = null, assurance = null, site = null } = u;
    Object.assign(q, copy({ answeredZone, proofs, assurance, site }), {
      state: u.state,
      answeredAt: u.quiet ? null : now,
      refusal: u.refusal ?? null,
      edition: u.edition ?? null,
      logged: !u.quiet,
    });
    this.changes += 1;
    if (u.quiet) return true;
    for (const batch of [...(u.proofs ?? []), u.assurance?.stepUp, u.assurance?.taintedBy, u.site]) {
      const kept = batch && this.#batches(q.deviceId).find((b) => b.c.root === batch.root);
      if (kept) kept.neededUntil = Math.max(kept.neededUntil ?? 0, q.expiresAt + this.#keeping().answers);
    }
    q.ended = this.#log("answer", now, {
      queryId,
      verifierId: q.verifierId,
      deviceId: q.deviceId,
      state: u.state,
      zoneId: u.answeredZone?.zoneId,
      reason: u.refusal,
      rating: u.assurance && { level: u.assurance.level, score: u.assurance.score },
      site: u.assurance?.site ?? undefined,
      roots: u.proofs?.map((p) => p.root),
    });
    return true;
  }

  // ---- anonymous headcounts ----

  async setMember({ deviceId, member, time }: { deviceId: string; member: string | null; time: number }): Promise<"ok" | "stale"> {
    const current = this.data.members.get(deviceId);
    if (current && time <= current.time) return "stale";
    this.data.members.set(deviceId, { member, time });
    this.changes += 1;
    return "ok";
  }

  async member(deviceId: string): Promise<string | null> {
    return this.data.members.get(deviceId)?.member ?? null;
  }

  async membersConsentingTo(verifierId: string): Promise<{ deviceId: string; member: string }[]> {
    return [...this.data.members]
      .flatMap(([deviceId, { member }]) => (member !== null && this.data.consents.get(pair(deviceId, verifierId))?.granted ? [{ deviceId, member }] : []))
      .sort((a, b) => between(a.deviceId, b.deviceId));
  }

  async addHeadcount(h: NewHeadcount, budget: number, now: number): Promise<"ok" | "repeated" | "over-budget"> {
    const { headcountId, verifierId, organisation, zone, purpose, tStart, tEnd, issuedAt, closesAt, signature, edition, phones, entries, entriesRoot } = h;
    if (this.data.headcounts.has(headcountId)) return "repeated";
    const details = { headcountId, verifierId, zone, purpose, tStart, tEnd };
    if (usageOf(this.#headcountTimes(organisation, now), budget, now).used >= budget) {
      this.#log("refusal", now, { ...details, reason: "over-budget" });
      return "over-budget";
    }
    const asked = { headcountId, verifierId, organisation, zone, purpose, tStart, tEnd, issuedAt, closesAt, signature, edition, phones, entriesRoot };
    this.data.headcounts.set(headcountId, copy({ ...asked, entries, closed: false, shown: null }));
    this.data.marks.set(headcountId, new Map());
    this.#log("headcount", now, { ...details, phones, entriesRoot });
    return "ok";
  }

  async headcountTimes(organisation: string, now: number): Promise<number[]> {
    return this.#headcountTimes(organisation, now);
  }

  #headcountTimes = (organisation: string, now: number): number[] =>
    [...this.data.headcounts.values()]
      .filter((h) => h.organisation === organisation && h.issuedAt > now - BUDGET_SECONDS)
      .map((h) => h.issuedAt)
      .sort((a, b) => a - b);

  async headcount(headcountId: string): Promise<StoredHeadcount | undefined> {
    const h = this.data.headcounts.get(headcountId);
    return h && withoutEntries(h);
  }

  async headcountsBy(verifierId: string): Promise<StoredHeadcount[]> {
    return [...this.data.headcounts.values()]
      .filter((h) => h.verifierId === verifierId)
      .sort((a, b) => b.issuedAt - a.issuedAt || between(a.headcountId, b.headcountId))
      .slice(0, 50)
      .map(withoutEntries);
  }

  async openHeadcounts(deviceId: string, now: number): Promise<StoredHeadcount[]> {
    return [...this.data.headcounts.values()]
      .filter((h) => !h.closed && h.closesAt >= now && this.data.consents.get(pair(deviceId, h.verifierId))?.granted)
      .sort((a, b) => a.issuedAt - b.issuedAt || between(a.headcountId, b.headcountId))
      .map(withoutEntries);
  }

  async entries(headcountId: string): Promise<string[] | undefined> {
    return this.data.headcounts.get(headcountId)?.entries?.slice();
  }

  async addMark(headcountId: string, { nullifier, proof }: Mark): Promise<boolean> {
    if (this.data.headcounts.get(headcountId)?.closed !== false) return false;
    const marks = this.data.marks.get(headcountId)!;
    if (!marks.has(nullifier)) marks.set(nullifier, copy(proof));
    this.changes += 1;
    return true;
  }

  async marks(headcountId: string): Promise<Mark[]> {
    return copy(this.#marks(headcountId));
  }

  #marks = (headcountId: string): Mark[] =>
    [...(this.data.marks.get(headcountId) ?? [])].map(([nullifier, proof]) => ({ nullifier, proof })).sort((a, b) => between(a.nullifier, b.nullifier));

  // ---- the audit log ----

  async settle(now: number): Promise<void> {
    this.#logEnded(now);
    if (now < this.data.cleanAt) return;
    this.#deleteOld(now);
    this.data.cleanAt = now + CLEAN_EVERY;
  }

  #deleteOld(now: number): void {
    const { batches, answers } = this.#keeping();
    const { data } = this;
    this.changes += 1;
    for (const [id, q] of data.queries) if (q.logged && q.expiresAt < now - answers) data.queries.delete(id);
    for (const [id, all] of data.batches) this.#setBatches(id, all.filter((b) => (b.neededUntil ?? b.c.receivedAt + batches) >= now));
    for (const [id, h] of data.headcounts) if (h.closed && h.closesAt < now - answers) (data.headcounts.delete(id), data.marks.delete(id));
    for (const e of data.audit) if (e.deviceId !== null && e.time < now - answers) e.deviceId = e.salt = null;
    const asked = new Set([...data.queries.values()].map((q) => q.deviceId));
    for (const [id, d] of data.devices) if (d.erasedAt !== null && d.erasedAt < now - batches && !asked.has(id) && !data.batches.has(id)) data.devices.delete(id);
  }

  async audit(after = 0, limit = 1000): Promise<AuditEntry[]> {
    return this.data.audit.slice(after, after + limit).map(toAuditEntry);
  }

  #latest = (which: (e: Entry) => boolean, limit: number) => this.data.audit.filter(which).reverse().slice(0, limit).map(toAuditEntry);

  async auditOf(verifierId: string): Promise<AuditEntry[]> {
    return this.#latest((e) => e.verifierId === verifierId, OWN_ENTRIES);
  }

  async auditAbout(deviceId: string, limit = Infinity): Promise<AuditEntry[]> {
    return this.#latest((e) => e.deviceId === deviceId, limit);
  }

  async auditEntry(seq: number): Promise<AuditEntry | undefined> {
    const e = this.data.audit[seq - 1];
    return e && toAuditEntry(e);
  }

  async lastEntryOf(verifierId: string): Promise<number> {
    return this.data.audit.reduce((last, e) => (e.verifierId === verifierId ? e.seq : last), 0);
  }

  #log(type: AuditType, now: number, details: Details): number {
    this.#logEnded(now);
    this.#recordBatches(now);
    return this.#append(type, now, details);
  }

  #recordBatches(now: number): void {
    const batches = this.#unrecorded();
    if (batches.length === 0) return;
    const tree = treeOver(batches.map((b) => toBase64url(leafOf(textHash(batchText(b.c))))));
    const entry = this.#append("batches", now, { count: batches.length, root: tree.root });
    for (const [index, b] of batches.entries()) Object.assign(b, { entry, place: { index, path: inclusionPath(tree.nodes, index, batches.length) } });
  }

  #logEnded(now: number): void {
    const questions = [...this.data.queries.values()].filter((q) => !q.logged && q.expiresAt < now).sort((a, b) => a.expiresAt - b.expiresAt || a.seq - b.seq);
    const headcounts = [...this.data.headcounts.values()]
      .filter((h) => !h.closed && h.closesAt < now)
      .sort((a, b) => a.closesAt - b.closesAt || between(a.headcountId, b.headcountId));
    const ended = [...questions.map((q) => ({ at: q.expiresAt, log: () => this.#endQuestion(q) })), ...headcounts.map((h) => ({ at: h.closesAt, log: () => this.#closeHeadcount(h) }))];
    for (const { log } of ended.sort((a, b) => a.at - b.at)) log();
  }

  #endQuestion(q: Asked): void {
    q.logged = true;
    q.ended = this.#append("answer", q.expiresAt, { queryId: q.queryId, verifierId: q.verifierId, deviceId: q.deviceId, state: "no-proof" });
  }

  #closeHeadcount(h: Count): void {
    const marks = this.#marks(h.headcountId);
    const count = shownCount(marks.length, h.phones);
    this.data.marks.set(h.headcountId, new Map(marks.slice(0, count ?? 0).map((m) => [m.nullifier, m.proof])));
    Object.assign(h, { closed: true, shown: count, entries: null });
    this.#append("counted", h.closesAt, { headcountId: h.headcountId, verifierId: h.verifierId, count });
  }

  #append(type: AuditType, time: number, { deviceId, ...rest }: Details): number {
    const last = this.data.audit.at(-1) ?? NO_HEAD;
    const salt = deviceId === undefined ? null : newSalt();
    const details = JSON.stringify(deviceId === undefined ? rest : { ...rest, phone: textHash(phoneText({ deviceId, salt: salt! })) });
    const entry = { seq: last.seq + 1, time, type, details, prevHash: last.hash };
    const hash = textHash(auditText(entry));
    this.data.audit.push({ ...entry, hash, verifierId: rest.verifierId ?? null, deviceId: deviceId ?? null, salt });
    this.#grow(entry.seq, hash);
    this.changes += 1;
    return entry.seq;
  }

  // ---- the hash tree over the log ----

  readonly #nodes: Nodes = (level, place) => this.data.nodes[level][place];

  #grow(seq: number, entryHash: string): void {
    let [level, place, hash] = [0, seq - 1, leafOf(entryHash) as Uint8Array];
    (this.data.nodes[0] ??= [])[place] = hash;
    while (place % 2 === 1) {
      hash = nodeOf(this.#nodes(level, place - 1), hash);
      [level, place] = [level + 1, (place - 1) / 2];
      (this.data.nodes[level] ??= [])[place] = hash;
    }
  }

  async figures(now: number): Promise<Record<string, number>> {
    const { data } = this;
    return {
      phones: [...data.devices.values()].filter((d) => d.erasedAt === null).length,
      verifiers: data.verifiers.size,
      questions_waiting: [...data.queries.values()].filter((q) => !q.logged && q.expiresAt >= now && q.state === "waiting").length,
      webhooks_waiting: 0,
      log_entries: data.audit.length,
      database_bytes: 0,
    };
  }

  async logKey(): Promise<LogKey> {
    if (!this.data.logKey) {
      const made = await makeLogKey();
      if (!this.data.logKey) {
        this.data.logKey = made;
        this.changes += 1;
      }
    }
    return this.data.logKey;
  }

  async logTree(): Promise<Tree> {
    const size = this.data.audit.length;
    return { size, root: rootOf(this.#nodes, size) };
  }

  async logGrowth(from: number, to: number): Promise<string[]> {
    return growthPath(this.#nodes, from, to);
  }

  async logPath(seq: number, size: number): Promise<string[]> {
    return inclusionPath(this.#nodes, seq - 1, size);
  }

  async placeOf(deviceId: string, root: string): Promise<{ entry: number; index: number; path: string[] } | undefined> {
    const b = this.#batches(deviceId).find((o) => o.c.root === root);
    return b?.entry ? { entry: b.entry, ...copy(b.place!) } : undefined;
  }

  // ---- webhooks ----

  async setHook(): Promise<void> {
    throw new Error("a server inside a web page can't send webhooks");
  }
  async removeHook(): Promise<boolean> {
    return false;
  }
  async hook(): Promise<Hook | undefined> {
    return undefined;
  }
  async hooksDue(): Promise<string[]> {
    return [];
  }
  async messagesDue(): Promise<Message[]> {
    return [];
  }
  async messageTried(): Promise<void> {}
}

function shown(v: (Verifier & { tokenHash: string }) | undefined): Verifier | undefined {
  if (!v) return undefined;
  const { tokenHash: _, ...rest } = v;
  return rest;
}

const withoutEntries = ({ entries: _, ...rest }: Count): StoredHeadcount => copy(rest);

const toAuditEntry = ({ verifierId: _, deviceId, salt, ...rest }: Entry): AuditEntry => ({ ...rest, ...(salt === null ? {} : { phone: { deviceId: deviceId!, salt } }) });
