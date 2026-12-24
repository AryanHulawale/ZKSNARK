// The audit log's hash chain: anyone holding the entries can see whether one was changed,
// removed or added, without trusting the server that kept them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { auditText, NO_HEAD, verifyAudit, type AuditEntry } from "../packages/core/src/audit.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

// A log of `length` entries, chained as the store chains them.
function chain(length: number): AuditEntry[] {
  const entries: AuditEntry[] = [];
  let prevHash = NO_HEAD.hash;
  for (let seq = 1; seq <= length; seq += 1) {
    const body = { seq, time: 1_766_300_000 + seq, type: "question" as const, details: JSON.stringify({ queryId: `q${seq}`, verifierId: "site-a" }), prevHash };
    const hash = sha256(auditText(body));
    entries.push({ ...body, hash });
    prevHash = hash;
  }
  return entries;
}

// The log again, with entry `seq` changed, and every hash from there on made to fit.
function rewritten(entries: AuditEntry[], seq: number, details: string): AuditEntry[] {
  let prevHash = entries[seq - 2]?.hash ?? NO_HEAD.hash;
  return entries.map((entry) => {
    if (entry.seq < seq) return entry;
    const body = { ...entry, prevHash, details: entry.seq === seq ? details : entry.details };
    const hash = sha256(auditText(body));
    prevHash = hash;
    return { ...body, hash };
  });
}

test("an untouched log checks out, and its head is the last entry's", async () => {
  const entries = chain(5);
  assert.deepEqual(await verifyAudit(entries), { ok: true, head: { seq: 5, hash: entries[4].hash } });
  assert.deepEqual(await verifyAudit([]), { ok: true, head: NO_HEAD });
});

test("changing any field of any entry breaks the chain at that entry", async () => {
  const entries = chain(4);
  const changes: Partial<AuditEntry>[] = [{ time: 1 }, { type: "answer" }, { details: "{}" }, { hash: "x".repeat(43) }, { prevHash: "x".repeat(43) }];
  for (const [i, entry] of entries.entries()) {
    for (const change of changes) {
      const altered = entries.map((e, j) => (j === i ? { ...entry, ...change } : e));
      assert.deepEqual(await verifyAudit(altered), { ok: false, brokenAt: entry.seq }, `entry ${entry.seq}: ${Object.keys(change)}`);
    }
  }
});

test("removing, swapping or repeating entries breaks the chain", async () => {
  const [a, b, c, d] = chain(4);
  assert.deepEqual(await verifyAudit([a, c, d]), { ok: false, brokenAt: 3 });
  assert.deepEqual(await verifyAudit([b, c, d]), { ok: false, brokenAt: 2 });
  assert.deepEqual(await verifyAudit([a, c, b, d]), { ok: false, brokenAt: 3 });
  assert.deepEqual(await verifyAudit([a, a, b]), { ok: false, brokenAt: 1 });
});

test("a renumbered entry doesn't fit, even when its own hash is right", async () => {
  const [a, b] = chain(2);
  const body = { ...b, seq: 3 };
  assert.deepEqual(await verifyAudit([a, { ...body, hash: sha256(auditText(body)) }]), { ok: false, brokenAt: 3 });
});

// ---------------- against a server that rewrites the whole log ----------------

test("a log rewritten with fitting hashes passes alone, but not next to a head seen before", async () => {
  const entries = chain(5);
  const seen = { seq: 3, hash: entries[2].hash };
  const forged = rewritten(entries, 2, "{}");
  assert.equal((await verifyAudit(forged)).ok, true, "nothing in the log itself gives it away");
  assert.deepEqual(await verifyAudit(forged, { seen }), { ok: false, brokenAt: 3 });
  assert.equal((await verifyAudit(entries, { seen })).ok, true, "the honest log has grown past the same head");
  assert.equal((await verifyAudit(rewritten(entries, 4, "{}"), { seen })).ok, true, "a change after the head seen can't be told apart from new entries");
});

test("a log cut short of a head seen before doesn't pass", async () => {
  const entries = chain(5);
  assert.deepEqual(await verifyAudit(entries.slice(0, 3), { seen: { seq: 5, hash: entries[4].hash } }), { ok: false, brokenAt: 4 });
  assert.deepEqual(await verifyAudit([], { seen: { seq: 1, hash: entries[0].hash } }), { ok: false, brokenAt: 1 });
});

test("the log can be checked in parts, each from where the last one ended", async () => {
  const entries = chain(6);
  const first = await verifyAudit(entries.slice(0, 4));
  assert.ok(first.ok);
  assert.deepEqual(await verifyAudit(entries.slice(4), { from: first.head }), { ok: true, head: { seq: 6, hash: entries[5].hash } });
  assert.deepEqual(await verifyAudit(entries.slice(4)), { ok: false, brokenAt: 5 }, "it doesn't start at the beginning");
  assert.deepEqual(await verifyAudit(rewritten(entries, 2, "{}").slice(4), { from: first.head }), { ok: false, brokenAt: 5 });
});

test("the text an entry's hash is made of covers every part of the entry", () => {
  const entry = { seq: 1, time: 5, type: "question" as const, prevHash: NO_HEAD.hash, details: "{}" };
  for (const change of [{ seq: 2 }, { time: 6 }, { type: "answer" as const }, { prevHash: "x" }, { details: "[]" }]) {
    assert.notEqual(auditText({ ...entry, ...change }), auditText(entry), Object.keys(change)[0]);
  }
});

test("text in the details can't pass for another field", () => {
  const entry = { seq: 1, time: 5, type: "question" as const, prevHash: NO_HEAD.hash, details: "{}" };
  assert.notEqual(auditText(entry), auditText({ ...entry, details: "{}\n{}" }));
  assert.equal(auditText({ ...entry, details: '{"a":"x\\ny"}' }).split("\n").length, 6);
});
