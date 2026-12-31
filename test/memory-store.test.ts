// The store in memory gives the same answers as the SQLite one, whatever is asked of the two:
// long runs of random calls, made on both at once. And SHA-256 done here is Node's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyAudit, type AuditEntry } from "../packages/core/src/audit.ts";
import { isContinued, isIncluded, leafHash, rootOver } from "../packages/core/src/hashTree.ts";
import { MemoryStore } from "../packages/core/src/memoryStore.ts";
import { DEFAULT_POLICY } from "../packages/core/src/registry.ts";
import { sha256Now } from "../packages/core/src/sha256.ts";
import { SqliteStore, type Store } from "../packages/core/src/store.ts";

test("SHA-256 done at once is SHA-256", () => {
  for (let length = 0; length < 200; length++) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + length) % 256);
    const [a, b] = [bytes.subarray(0, length / 3), bytes.subarray(length / 3)];
    assert.equal(Buffer.from(sha256Now(a, b)).toString("hex"), createHash("sha256").update(bytes).digest("hex"), `${length} bytes`);
  }
});

const DAY = 86400;
const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };
const CLEAN = { readings: 11, simulated: 0, jumps: 0, glides: 0, coarse: 0, tooPrecise: 0, gaps: 0, clockOff: false };
const zone = { lat: 18.922, lon: 72.835, radiusMetres: 100 };

// The same numbers every time, from a seed.
function chance(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { below, one: <T>(list: readonly T[]) => list[below(list.length)], maybe: (p: number) => next() < p };
}

// Salts are random, so an entry about a phone has another hash in each store. Everything
// else has to agree.
const plain = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, v: unknown) => {
      if (typeof v === "bigint") return `${v}`;
      if (v instanceof Map) return [...v].sort(([a], [b]) => (a < b ? -1 : 1));
      if (key === "salt" || key === "hash" || key === "prevHash") return "-";
      if (key === "details") return (v as string).replace(/"phone":"[^"]+"/, '"phone":"-"');
      return v;
    }) ?? "null",
  );

async function run(seed: number, steps: number) {
  const { below, one, maybe } = chance(seed);
  const [sqlite, memory] = [new SqliteStore(), new MemoryStore()];
  let now = 1_800_000_000;
  let n = 0;
  const [phones, desks, organisations] = [["p1", "p2", "p3"], ["d1", "d2", "d3"], ["A", "B"]];
  const last = new Map<string, number>();
  const [queries, headcounts, roots]: string[][] = [["none"], ["none"], ["none"]];
  let version = 0;
  const did: string[] = [];

  async function both<T>(name: string, ask: (store: Store) => Promise<T>): Promise<T> {
    did.push(name);
    const [a, b] = [await ask(sqlite), await ask(memory)];
    assert.deepEqual(plain(b), plain(a), `seed ${seed}, step ${did.length}: ${did.slice(-6).join(", ")}`);
    return a;
  }

  for (const deviceId of phones) await both("addDevice", (s) => s.addDevice({ deviceId, publicKey: `key ${deviceId}` }));
  for (const [i, verifierId] of desks.entries()) {
    await both("addVerifier", (s) => s.addVerifier({ verifierId, name: `Desk ${3 - i}`, organisation: organisations[i % 2], createdAt: now }, `hash ${verifierId}`));
  }

  const acts: (() => Promise<unknown>)[] = [
    async () => (now += one([1, 30, 700, 3600, DAY, 9 * DAY, maybe(0.2) ? 95 * DAY : 5])),
    () => {
      const c = { deviceId: one(phones), verifierId: one(desks), granted: maybe(0.8), time: now - below(3), signature: `s${n++}`, ...(maybe(0.3) && { invite: `i${below(3)}` }) };
      return both("setConsent", (s) => s.setConsent(c, now));
    },
    () => {
      const deviceId = one(phones);
      const tFrom = maybe(0.1) ? now - DAY : Math.max(last.get(deviceId) ?? 0, now - 120) + 1;
      const c = { deviceId, root: maybe(0.05) ? one(roots) : `${n++}`, tFrom, tTo: tFrom + below(60), integrity: CLEAN, witness: "w", signature: `b${n}` };
      roots.push(c.root);
      return both("appendCommitment", (s) => s.appendCommitment(c, now)).then((done) => typeof done === "object" && last.set(deviceId, c.tTo));
    },
    () => {
      const queryId = maybe(0.05) ? one(queries) : `q${n++}`;
      queries.push(queryId);
      const [verifierId, deviceId, budget] = [one(desks), one(phones), 1 + below(6)];
      const q = { queryId, verifierId, deviceId, zone, side: "inside" as const, parts: 1, purpose: "Attendance", tStart: now - 60, tEnd: now, nonce: BigInt(n), issuedAt: now, expiresAt: now + one([60, 600]), signature: "s" };
      return both("addQuery", (s) => s.addQuery(q, { organisation: organisations[desks.indexOf(verifierId) % 2], budget }, now));
    },
    () => {
      const [queryId, state] = [one(queries), one(["proved", "denied", "refused", "no-proof"] as const)];
      const quiet = state === "no-proof" && maybe(0.5);
      const proofs = state === "proved" || state === "denied" ? [{ root: one(roots), proof }] : undefined;
      const assurance = proofs && { score: 100, level: "high" as const, findings: [], gate: "proceed" as const, taintedBy: maybe(0.3) ? { root: one(roots), tFrom: 1, tTo: 2 } : null, stepUp: null, site: null };
      const refusal = state === "refused" ? one(["over-budget", "too-narrow"] as const) : undefined;
      const update = { state, quiet, proofs, assurance, refusal, answeredZone: proofs && { zoneId: "z", name: "Z", ...zone }, edition: proofs && 1 };
      return both("closeQuery", (s) => s.closeQuery(queryId, update as Parameters<Store["closeQuery"]>[1], now));
    },
    () => both("setMember", (s) => s.setMember({ deviceId: "p1", member: null, time: now })),
    () => {
      const m = { deviceId: one(phones), member: maybe(0.8) ? `${below(9)}` : null, time: now - below(2) };
      return both("setMember", (s) => s.setMember(m));
    },
    () => {
      const headcountId = maybe(0.1) ? one(headcounts) : `h${n++}`;
      headcounts.push(headcountId);
      const verifierId = one(desks);
      const h = { headcountId, verifierId, zone, purpose: "Fire drill", tStart: now - 60, tEnd: now, issuedAt: now, closesAt: now + 60, signature: "s", organisation: organisations[desks.indexOf(verifierId) % 2], edition: 1, phones: 6 + below(6), entries: ["1", "2"], entriesRoot: "r" };
      return both("addHeadcount", (s) => s.addHeadcount(h, 3, now));
    },
    () => {
      const [id, nullifier] = [one(headcounts), `${below(12)}`];
      return both("addMark", (s) => s.addMark(id, { nullifier, proof } as Parameters<Store["addMark"]>[1]));
    },
    () => {
      const r = { version: maybe(0.9) ? ++version : version + 5, issuedAt: now, policy: { ...DEFAULT_POLICY, keepDays: one([1, 30, 90]), phoneDays: one([1, 7]) }, zones: [], verifiers: [], signature: "s" };
      return both("publishRegistry", (s) => s.publishRegistry(r, "me", now));
    },
    // The server takes nothing from a phone once it is erased, except the same request again.
    async () => {
      if (!maybe(0.1)) return;
      await both("eraseDevice", (s) => s.eraseDevice("p3", now));
      if (phones.length === 3) phones.pop();
    },
    () => {
      const [verifierId, what] = [one([...desks, "nobody"]), below(3)];
      if (what === 0) return both("closeVerifier", (s) => s.closeVerifier(verifierId, now));
      if (what === 1) return both("setToken", (s) => s.setToken(verifierId, `hash ${verifierId}`));
      return both("setVerifierKey", (s) => s.setVerifierKey(verifierId, "k", now));
    },
    () => {
      const [set, use, expires] = [`c${below(2)}`, maybe(0.3) ? undefined : `c${below(2)}`, now + below(60)];
      return both("setSetupCode", (s) => s.setSetupCode(set, expires)).then(() => both("claimAuthorizer", (s) => s.claimAuthorizer(use, "me", now + below(1))));
    },
    () => both("settle", (s) => s.settle(now)),
  ];
  const [phone, desk] = [() => one([...phones, "p3"]), () => one(desks)];
  const looks: (() => Promise<unknown>)[] = [
    ...["p1", "p2", "p3"].flatMap((d) => [
      () => both("device", (s) => s.device(d)),
      () => both("consentsOf", (s) => s.consentsOf(d)),
      () => both("batchesOf", (s) => s.batchesOf(d)),
      () => both("queriesAbout", (s) => s.queriesAbout(d)),
      () => both("pendingQueries", (s) => s.pendingQueries(d, now)),
      () => both("auditAbout", (s) => s.auditAbout(d)),
      () => both("openHeadcounts", (s) => s.openHeadcounts(d, now)),
      () => both("member", (s) => s.member(d)),
      () => both("commitmentsOverlapping", (s) => s.commitmentsOverlapping(d, now - 300, now - 60)),
    ]),
    ...desks.flatMap((v) => [
      () => both("verifier", (s) => s.verifier(v)),
      () => both("verifierByTokenHash", (s) => s.verifierByTokenHash(`hash ${v}`)),
      () => both("devicesConsentingTo", (s) => s.devicesConsentingTo(v)),
      () => both("queriesBy", (s) => s.queriesBy(v)),
      () => both("queriesBy page", (s) => s.queriesBy(v, { limit: 3, before: 40, from: now - DAY, to: now })),
      () => both("headcountsBy", (s) => s.headcountsBy(v)),
      () => both("membersConsentingTo", (s) => s.membersConsentingTo(v)),
      () => both("auditOf", (s) => s.auditOf(v)),
      () => both("lastEntryOf", (s) => s.lastEntryOf(v)),
    ]),
    () => both("verifiers", (s) => s.verifiers()),
    () => both("authorizer", (s) => s.authorizer()),
    () => both("registry", (s) => s.registry()),
    () => both("registry 2", (s) => s.registry(2)),
    () => both("keeping", (s) => s.keeping()),
    () => both("questionTimes", (s) => s.questionTimes("A", now)),
    () => both("headcountTimes", (s) => s.headcountTimes("B", now)),
    () => both("audit", (s) => s.audit(3, 50)),
    () => both("figures", async (s) => ({ ...(await s.figures(now)), database_bytes: 0 })),
  ];
  for (let i = 0; i < steps; i++) {
    await one(acts)();
    if (i % 10 === 0) for (const look of looks) await look();
    const [root, queryId, headcountId, d] = [one(roots), one(queries), one(headcounts), phone()];
    await both("commitment", (s) => s.commitment(d, root));
    await both("consent", (s) => s.consent(d, desk()).then(() => s.keyOf(d)));
    await both("placeOf", (s) => s.placeOf(d, root).then((p) => p && { entry: p.entry, index: p.index, steps: p.path.length }));
    await both("query", (s) => s.query(queryId));
    await both("headcount", (s) => s.headcount(headcountId));
    await both("marks", (s) => s.marks(headcountId));
    await both("entries", (s) => s.entries(headcountId));
  }
  return { memory, did };
}

test("the two stores agree, whatever is done to them", { concurrency: true }, async () => {
  const used = new Set<string>();
  for (let seed = 1; seed <= 25; seed++) for (const name of (await run(seed, 150)).did) used.add(name);
  assert.ok(used.has("eraseDevice") && used.has("closeQuery") && used.has("addMark"));
});

test("its log is whole, and can be checked like any other", async () => {
  const { memory } = await run(99, 200);
  const entries: AuditEntry[] = await memory.audit(0, 100_000);
  assert.ok(entries.length > 20);
  assert.equal((await verifyAudit(entries)).ok, true);
  const tree = await memory.logTree();
  assert.equal(tree.size, entries.length);
  for (const seq of [1, 7, entries.length]) assert.ok(await isIncluded(await leafHash(entries[seq - 1].hash), seq - 1, tree.size, await memory.logPath(seq, tree.size), tree.root));
  const empty = await new MemoryStore().logTree();
  assert.deepEqual(empty, await new SqliteStore().logTree());
  const shorter = { size: 5, root: await rootOver(await Promise.all(entries.slice(0, 5).map((e) => leafHash(e.hash)))) };
  assert.equal(await isContinued(shorter, tree, await memory.logGrowth(5, tree.size)), true);
});

test("put away and taken out again it goes on where it was, and it says when it has changed", async () => {
  const { memory } = await run(7, 120);
  const again = new MemoryStore(structuredClone(memory.data));
  assert.deepEqual(await again.audit(), await memory.audit());
  assert.deepEqual(await again.logTree(), await memory.logTree());
  assert.deepEqual(await again.logKey(), await new MemoryStore(structuredClone(again.data)).logKey());
  const before = again.changes;
  await again.verifiers();
  await again.audit();
  assert.equal(again.changes, before);
  await again.addDevice({ deviceId: "new", publicKey: "k" });
  assert.ok(again.changes > before);
  assert.equal(await memory.device("new"), undefined, "the copy is its own");
});
