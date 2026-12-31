// The signed log: what the server signs, and what a phone, a verifier or anybody with a receipt
// can check with it, without seeing the rest of the log.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { auditText, verifyAudit, type AuditType } from "../packages/core/src/audit.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { isContinued } from "../packages/core/src/hashTree.ts";
import { batchHash, checkLogged, follow, headMessage, isRecorded, matchesHead, verifyHead, type LoggedJson, type LogJson, type Recorded, type SignedHead } from "../packages/core/src/log.ts";
import { growthPath, inclusionPath, leafOf, makeLogKey, signHead, treeOver, type Nodes } from "../packages/core/src/logbook.ts";
import { resultToJson, Server, type Result } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { toBase64url } from "../packages/core/src/bytes.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { logNow } from "../apps/web/src/check/logNow.ts";
import { openOffice, questionFrom, SITE, T0 } from "./helpers.ts";
import { asked, BANDRA, insideThenAsked, registeredPhone, sendBatch, VERIFIER, walk, world, type World } from "./site.ts";

after(shutdown);

const details = (entry: { details: string }) => JSON.parse(entry.details) as Record<string, unknown>;
const leaf = (hash: string) => toBase64url(leafOf(hash));
const CLEAN = { readings: 11, simulated: 0, jumps: 0, glides: 0, coarse: 0, tooPrecise: 0, gaps: 0, clockOff: false };
const asJson = (r: Result): ResultJson => JSON.parse(JSON.stringify(resultToJson(r)));

// ---------------- what the server signs ----------------

test("the head is the hash tree over the whole log, signed with the log's own key", async () => {
  const w = await world();
  const log = await w.server.audit();
  const { key, head, growth } = await w.server.log();
  assert.equal(key, await w.server.logKey());
  assert.deepEqual({ ...head, signature: "" }, { size: log.length, root: treeOver(log.map((e) => leaf(e.hash))).root, time: T0, signature: "" });
  assert.equal(await verifyHead(key, head), true);
  assert.equal(growth, null, "nobody said what they had seen");
  for (const change of [{ size: 1 }, { root: log[0].hash }, { time: T0 + 1 }]) assert.equal(await verifyHead(key, { ...head, ...change }), false);
  assert.equal(await verifyHead((await createDeviceKeys()).publicKey, head), false);
});

test("the log's key stays the same, and the rules can't name another", async () => {
  const w = await world();
  assert.equal(await w.server.logKey(), await w.server.logKey());
  assert.equal(w.office.registry().logKey, await w.server.logKey());
  const wrong = await w.server.publish(await w.office.edition({ logKey: (await makeLogKey()).publicKey }));
  assert.ok(!wrong.ok && wrong.reason === "bad-registry" && /log/.test(wrong.problem!), JSON.stringify(wrong));
  assert.deepEqual(await w.server.publish(await w.office.edition({ logKey: undefined })), { ok: true }, "an older console names none");
});

test("a new head comes at most once a minute, so its size doesn't show what others do as they do it", async () => {
  const w = await world();
  const first = (await w.server.log()).head;
  await registeredPhone(w.server);
  w.at(T0 + 59);
  assert.deepEqual((await w.server.log()).head, first);
  w.at(T0 + 60);
  const { head, growth, key } = await w.server.log(first.size);
  assert.deepEqual([head.time, head.size], [T0 + 60, first.size + 1]);
  assert.equal(await verifyHead(key, head), true);
  assert.equal(await isContinued(first, head, growth!), true);
  assert.equal((await w.server.log(head.size + 1)).growth, null, "somebody saw a longer log than there is");
});

test("a head covers what had run out by the time it was signed", async () => {
  const w = await insideThenAsked();
  const { size } = (await w.server.log()).head;
  w.at(w.query.expiresAt + 5);
  const { head } = await w.server.log(); // the first anybody asks since
  assert.equal(head.size, size + 1);
  assert.deepEqual([(await w.server.audit()).at(-1)!.type, (await w.server.audit()).length], ["answer", head.size]);
});

test("an entry the head doesn't cover yet comes without the way to it, the very next one too", async () => {
  const w = await world();
  const { size } = (await w.server.log()).head;
  await registeredPhone(w.server); // one more entry: its permission
  const { head, entries } = await w.server.auditOf(VERIFIER);
  assert.deepEqual([head.size, entries[0].seq, entries[0].path], [size, size + 1, null]);
});

test("a head that couldn't be signed doesn't keep the next reader from getting one", async () => {
  const store = new SqliteStore();
  const server = new Server({ now: () => T0, store });
  await openOffice(server);
  const tree = store.logTree.bind(store);
  store.logTree = () => Promise.reject(new Error("the disk is full"));
  await assert.rejects(server.log(), /the disk is full/);
  store.logTree = tree;
  assert.equal((await server.log()).head.time, T0);
});

// ---------------- batches on record ----------------

test("whatever batches have come are put on record right before the next entry", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  const before = (await w.server.audit()).length;
  for (const from of [T0, T0 + 100]) {
    walk(phone, from, from + 60, 30);
    w.at(from + 70);
    assert.equal((await sendBatch(w.server, phone)).ok, true);
  }
  assert.equal((await w.server.audit()).length, before, "a batch by itself is no entry");
  w.at(T0 + 200);
  await asked(w, phone.deviceId);
  await asked(w, phone.deviceId, { tStart: T0 + 110 });
  const added = (await w.server.audit()).slice(before);
  assert.deepEqual(added.map((e) => e.type), ["batches", "question", "question"], "and only once");
  assert.equal(details(added[0]).count, 2);
  assert.equal((await verifyAudit(await w.server.audit())).ok, true);
});

// ---------------- what a verifier can check ----------------

// A proved answer, and the log's part about it a minute later.
async function proved(): Promise<{ w: Awaited<ReturnType<typeof insideThenAsked>>; result: ResultJson; logged: LoggedJson; key: string }> {
  const w = await insideThenAsked();
  assert.deepEqual(await w.server.respond(await w.phone.respond(w.query, SITE)), { ok: true, state: "proved" });
  return { w, ...(await loggedLater(w, w.query.queryId)) };
}

async function loggedLater(w: World, queryId: string) {
  w.at(w.server.now() + 60);
  const logged = await w.server.logged(queryId);
  assert.ok(logged, "the log has it all");
  return { result: asJson((await w.server.result(queryId))!), logged: structuredClone(logged), key: await w.server.logKey() };
}

test("a proof's batch can be shown to have been on record before the question was asked", async () => {
  const { result, logged, key } = await proved();
  assert.deepEqual(await checkLogged(result, logged, key), { valid: true, head: logged.head, entry: logged.question.seq });
  assert.deepEqual([logged.batches.length, logged.places.length], [1, 1]);
  assert.ok(logged.batches[0].seq < logged.question.seq && logged.question.seq < logged.answer.seq);
  assert.deepEqual(result.logged, { seq: logged.question.seq, hash: logged.question.hash }, "the verifier learns its entry when it asks");
});

test("before a signature covers the answer there is nothing to check yet", async () => {
  const w = await insideThenAsked();
  await w.server.log();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  assert.equal(await w.server.logged(w.query.queryId), undefined);
  assert.equal(await w.server.logged("no such question"), undefined);
});

test("nothing about it can be changed without the check noticing", async () => {
  const { result, logged, key, w } = await proved();
  const other = await makeLogKey();
  const forged = (change: Partial<SignedHead>) => signHead(other.privateKey, { ...logged.head, ...change });
  const [batches] = logged.batches;
  const [place] = logged.places;
  const cases: [string, Partial<LoggedJson>, RegExp][] = [
    ["a head somebody else signed", { head: await forged({}) }, /signature/],
    ["a head for another size", { head: { ...logged.head, size: logged.head.size + 1 } }, /signature/],
    ["a question with another time", { question: { ...logged.question, time: 1 } }, /isn't in the log/],
    ["an answer from elsewhere in the log", { answer: logged.question }, /how it ended/],
    ["another entry as the question", { question: logged.answer }, /the question/],
    ["no path", { question: { ...logged.question, path: null } }, /isn't in the log/],
    ["a path that leads nowhere", { answer: { ...logged.answer, path: [...logged.answer.path!].reverse() } }, /isn't in the log/],
    ["another number of batches", { batches: [{ ...batches, details: batches.details.replace(/"count":\d+/, '"count":7') }] }, /isn't in the log/],
    ["no batches", { batches: [], places: [] }, /isn't on record/],
    ["no place for it", { places: [] }, /isn't on record/],
    ["another place", { places: [{ ...place, index: 5 }] }, /isn't on record/],
    ["another batch's place", { places: [{ ...place, root: "1" }] }, /isn't on record/],
    ["the question passed off as a list of batches", { batches: [logged.question], places: [{ ...place, entry: logged.question.seq }] }, /isn't on record/],
  ];
  for (const [what, change, why] of cases) {
    const verdict = await checkLogged(result, { ...logged, ...change }, key);
    assert.ok(!verdict.valid, what);
    assert.match(verdict.reason, why, what);
  }
  const state = await checkLogged({ ...result, state: "denied" }, logged, key);
  assert.ok(!state.valid && /how it ended/.test(state.reason));
  const proofs = await checkLogged({ ...result, proofs: [{ ...result.proofs![0], root: "2" }] }, logged, key);
  assert.ok(!proofs.valid && /how it ended/.test(proofs.reason), "the log names other batches");
  const unnamed = await checkLogged(result, logged, undefined);
  assert.ok(!unnamed.valid && /rules/.test(unnamed.reason));
  const nonsense = await checkLogged(result, { ...logged, question: { ...logged.question, details: "{" } } as LoggedJson, key);
  assert.equal(nonsense.valid, false);
  const remembered = await checkLogged({ ...result, logged: { seq: result.logged!.seq, hash: w.office.registry().logKey! } }, logged, key);
  assert.ok(!remembered.valid && /when you asked/.test(remembered.reason), "the server had said another entry was the question's");
});

// A log of one's own making, signed the way the server signs its log.
async function logOf(entries: [AuditType, object][]) {
  const { publicKey, privateKey } = await makeLogKey();
  let prevHash = "";
  const chain = entries.map(([type, about], i) => {
    const body = { seq: i + 1, time: T0 + i, type, details: JSON.stringify(about), prevHash };
    prevHash = createHash("sha256").update(auditText(body)).digest("base64url");
    return { ...body, hash: prevHash };
  });
  const tree = treeOver(chain.map((e) => leaf(e.hash)));
  const head = await signHead(privateKey, { size: chain.length, root: tree.root, time: T0 });
  return { key: publicKey, head, entries: chain.map((e, i): Recorded => ({ ...e, path: inclusionPath(tree.nodes, i, chain.length) })) };
}

test("only a batch on record before the question counts, and only one after it as a step-up", async () => {
  const batch = (root: string) => ({ deviceId: "d", root, tFrom: 1, tTo: 2, integrity: CLEAN, witness: "w", signature: `signed ${root}` });
  const [old, fresh, scanned] = [batch("11"), batch("22"), batch("33")];
  const result = {
    queryId: "q",
    state: "proved",
    logged: null,
    proofs: [{ root: "11" }],
    assurance: { stepUp: { root: "22" } },
    evidence: { commitments: [old], stepUp: fresh, site: { commitment: scanned } },
  } as unknown as ResultJson;
  // Each step is a list of batches that came, "ask" or "answer".
  const verdictOn = async (...steps: ("ask" | "answer" | (typeof old)[])[]) => {
    const lists = new Map<number, { batches: (typeof old)[]; nodes: Nodes }>();
    const entries: [AuditType, object][] = [];
    for (const step of steps) {
      if (step === "ask") entries.push(["question", { queryId: "q" }]);
      else if (step === "answer") entries.push(["answer", { queryId: "q", state: "proved", roots: ["11"] }]);
      else {
        const tree = treeOver(await Promise.all(step.map(async (c) => leaf(await batchHash(c)))));
        entries.push(["batches", { count: step.length, root: tree.root }]);
        lists.set(entries.length, { batches: step, nodes: tree.nodes });
      }
    }
    const log = await logOf(entries);
    const places = [...lists].flatMap(([entry, { batches, nodes }]) =>
      batches.map((c, index) => ({ root: c.root, entry, index, path: inclusionPath(nodes, index, batches.length) })),
    );
    const kind = (type: AuditType) => log.entries.filter((e) => e.type === type);
    const logged = { head: log.head, question: kind("question")[0], answer: kind("answer")[0], batches: kind("batches"), places };
    const verdict = await checkLogged(result, logged, log.key);
    return verdict.valid ? "valid" : verdict.reason;
  };
  assert.equal(await verdictOn([old, scanned], "ask", [fresh], "answer"), "valid");
  assert.equal(await verdictOn([old], [scanned], "ask", [fresh], "answer"), "valid");
  assert.match(await verdictOn([scanned], "ask", [old, fresh], "answer"), /only after the question/);
  assert.match(await verdictOn([old], "ask", [scanned, fresh], "answer"), /only after the question/);
  assert.match(await verdictOn([old, scanned, fresh], "ask", "answer"), /before the question/);
  assert.match(await verdictOn([old, scanned], "ask", "answer", [fresh]), /after the answer/);
  assert.match(await verdictOn([old, scanned], "ask", "answer"), /isn't on record/);
});

test("how another question ended says nothing about this one", async () => {
  const result = { queryId: "q", state: "no-proof", logged: null, proofs: null, evidence: null, assurance: null } as unknown as ResultJson;
  const verdictOn = async (type: AuditType, about: object) => {
    const { key, head, entries } = await logOf([["question", { queryId: "q" }], [type, about]]);
    const verdict = await checkLogged(result, { head, question: entries[0], answer: entries[1], batches: [], places: [] }, key);
    return verdict.valid ? "valid" : verdict.reason;
  };
  assert.equal(await verdictOn("answer", { queryId: "q", state: "no-proof" }), "valid");
  assert.match(await verdictOn("answer", { queryId: "another", state: "no-proof" }), /how it ended/);
  assert.equal(await verdictOn("consent", { closed: ["another", "q"] }), "valid");
  assert.match(await verdictOn("consent", { closed: ["another"] }), /how it ended/);
  assert.match(await verdictOn("consent", {}), /how it ended/);
  assert.match(await verdictOn("counted", { queryId: "q", state: "no-proof" }), /how it ended/);
});

test("what stands for a batch in the log changes with anything the phone signed, and with its signature", async () => {
  const batch = { deviceId: "d", root: "11", tFrom: 1, tTo: 2, integrity: CLEAN, witness: "w", signature: "s" };
  const changed = [{ deviceId: "e" }, { root: "12" }, { tFrom: 0 }, { tTo: 3 }, { integrity: { ...CLEAN, glides: 1 } }, { witness: "v" }, { signature: "t" }];
  const hashes = await Promise.all([{}, ...changed].map((change) => batchHash({ ...batch, ...change })));
  assert.equal(new Set(hashes).size, hashes.length);
});

test("a step-up's fresh batch is on record after the question, and the others before it", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 0, { accuracy: 150 }); // coarse: rated MEDIUM, so the gate wants a fresh fix
  w.at(T0 + 310);
  assert.equal((await sendBatch(w.server, phone)).ok, true);
  w.at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  w.at(T0 + 410);
  walk(phone, T0 + 410, T0 + 410, 30, 0, { accuracy: 5 });
  const fresh = await phone.closeBatch();
  assert.equal((await w.server.commit(fresh)).ok, true);
  assert.deepEqual(await w.server.respond(await phone.respond(query, SITE, { stepUp: fresh.root })), { ok: true, state: "proved" });
  const { result, logged, key } = await loggedLater(w, query.queryId);
  assert.equal(result.assurance?.stepUp?.root, fresh.root);
  assert.equal((await checkLogged(result, logged, key)).valid, true);
  const [before, after] = logged.batches.map((b) => b.seq);
  assert.ok(before < logged.question.seq && after > logged.question.seq, "two entries, one on each side");
  // The batch it already had, passed off as the fresh one.
  const swapped = structuredClone(result);
  swapped.evidence!.stepUp = swapped.evidence!.commitments[0];
  const verdict = await checkLogged(swapped, logged, key);
  assert.ok(!verdict.valid && /before the question/.test(verdict.reason), JSON.stringify(verdict));
});

test("an answer without a proof is on record too, however it ended", async () => {
  const w = await insideThenAsked();
  const declined = await asked(w, w.phone.deviceId, { zone: BANDRA });
  await w.server.respond(await w.phone.decline(w.query.queryId));
  await w.server.respond(await w.phone.refuse(declined.queryId, "too-narrow", "explained"));
  const open = await asked(w, w.phone.deviceId);
  await w.server.setConsent(await w.phone.consent(VERIFIER, "revoke", w.server.now()));
  for (const [q, type, state] of [[w.query, "answer", "no-proof"], [declined, "answer", "refused"], [open, "consent", "no-proof"]] as const) {
    const { result, logged, key } = await loggedLater(w, q.queryId);
    assert.deepEqual([logged.answer.type, result.state, logged.batches], [type, state, []]);
    assert.equal((await checkLogged(result, logged, key)).valid, true, type);
    assert.equal((await checkLogged({ ...result, state: "proved" }, logged, key)).valid, false);
  }
});

// ---------------- keeping an eye on it ----------------

test("a verifier's own entries come with the way to the head, and no others", async () => {
  const { w, key } = await proved();
  await w.office.hire("rival-desk", "Rival");
  const { head, entries } = await w.server.auditOf(VERIFIER);
  assert.deepEqual(entries.map((e) => e.type), ["answer", "question", "consent"]);
  for (const entry of entries) assert.equal(await isRecorded(entry, head), true);
  assert.equal(await isRecorded({ ...entries[0], time: 0 }, head), false);
  assert.equal(await verifyHead(key, head), true);
  assert.deepEqual((await w.server.auditOf("rival-desk")).entries, []);
  const fresh = await asked(w, w.phone.deviceId);
  const [last] = (await w.server.auditOf(VERIFIER)).entries;
  assert.deepEqual([details(last).queryId, last.path], [fresh.queryId, null], "the next head will cover it");
});

test("whoever saw a head before can tell that the log has only grown", async () => {
  const w = await world();
  const key = await w.server.logKey();
  const seen = await follow(undefined, await w.server.log(), key, T0);
  assert.ok(seen.ok);
  await registeredPhone(w.server);
  w.at(T0 + 100);
  const later = await w.server.log(seen.seen.head.size);
  const next = await follow(seen.seen, later, key, T0 + 100);
  assert.deepEqual(next, { ok: true, seen: { key, head: later.head, since: T0 } });
  assert.deepEqual(await follow({ key, head: later.head, since: T0 }, await w.server.log(later.head.size), key, T0 + 101), next, "the same head again is fine");
});

test("a log that was rewritten, cut short, frozen or signed by somebody else doesn't pass", async () => {
  const mine = await makeLogKey();
  const offered = async (names: string[], from: number, time: number, by = mine): Promise<LogJson> => {
    const { root, nodes } = treeOver(names.map((name) => leaf(Buffer.from(name).toString("base64url"))));
    const growth = from > names.length ? null : growthPath(nodes, from, names.length);
    return { key: by.publicKey, head: await signHead(by.privateKey, { size: names.length, root, time }), growth };
  };
  const seen = { key: mine.publicKey, head: (await offered(["a", "b", "c"], 0, T0)).head, since: T0 };
  const problem = async (given: LogJson | Promise<LogJson>, now = T0 + 60, key: string | undefined = mine.publicKey) => {
    const followed = await follow(seen, await given, key, now);
    return followed.ok ? "none" : followed.problem;
  };
  assert.equal(await problem(offered(["a", "b", "c", "d"], 3, T0 + 60)), "none");
  assert.equal(await problem(offered(["a", "x", "c", "d"], 3, T0 + 60)), "rewritten");
  assert.equal(await problem(offered(["a", "x", "c"], 3, T0 + 60)), "rewritten");
  assert.equal(await problem(offered(["a", "b"], 3, T0 + 60)), "rewritten");
  assert.equal(await problem({ ...(await offered(["a", "b", "c", "d"], 3, T0 + 60)), growth: null }), "rewritten");
  assert.equal(await problem(offered(["a", "b", "c", "d"], 3, T0 + 60), T0 + 60 + 601), "old");
  assert.equal(await problem(offered(["a", "b", "c", "d"], 3, T0 + 60, await makeLogKey())), "other-key");
  assert.equal(await problem({ ...(await offered(["a", "b", "c", "d"], 3, T0 + 60, await makeLogKey())), key: mine.publicKey }), "bad-signature");
  const unnamed = await follow(seen, await offered(["a", "b", "c", "d"], 3, T0 + 60), undefined, T0 + 60);
  assert.ok(!unnamed.ok && unnamed.problem === "no-key");
  const caught = await follow(seen, await offered(["a", "x", "c", "d"], 3, T0 + 60), mine.publicKey, T0 + 60);
  assert.ok(!caught.ok && caught.heads);
  for (const head of caught.heads) assert.equal(await verifyHead(mine.publicKey, head), true, "both signed by the server: anybody can see it");
});

test("rules that name another log's key start it afresh", async () => {
  const [old, next] = [await makeLogKey(), await makeLogKey()];
  const head = (by: typeof old, size: number) => signHead(by.privateKey, { size, root: treeOver([]).root, time: T0 });
  const offered = { key: next.publicKey, head: await head(next, 0), growth: null };
  assert.deepEqual(await follow({ key: old.publicKey, head: await head(old, 9), since: 1 }, offered, next.publicKey, T0), {
    ok: true,
    seen: { key: next.publicKey, head: offered.head, since: T0 },
  });
});

test("whoever reads the whole log can tell that the head everybody else gets is about it", async () => {
  const w = await insideThenAsked();
  const { head } = await w.server.log();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  const log = structuredClone(await w.server.audit());
  assert.ok(log.length > head.size, "it has grown since");
  assert.equal(await matchesHead(log, head), true);
  assert.equal(await matchesHead(log.slice(0, head.size), head), true);
  assert.equal(await matchesHead(log.slice(0, head.size - 1), head), false, "the head covers more than the authorizer was shown");
  assert.equal(await matchesHead(log.with(1, { ...log[1], hash: log[2].hash }), head), false);
  assert.equal(await matchesHead(log.with(1, log[2]).with(2, log[1]), head), false);
});

test("a head's text can't be taken for any other message", () => {
  assert.equal(headMessage({ size: 3, root: "r", time: 5 }), "queryguard/log-head/v1\n3\nr\n5");
});

// ---------------- what a phone can check ----------------

test("a phone reads what the log says about it, questions the server turned away included", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  const query = await asked(w, phone.deviceId);
  await w.server.setConsent(await phone.consent(VERIFIER, "revoke", T0 + 1));
  assert.deepEqual(await w.server.ask(await questionFrom(w.desk, phone.deviceId, T0)), { ok: false, reason: "not-allowed" });
  w.at(T0 + 60);
  const read = await w.server.phoneLog({ deviceId: phone.deviceId, time: T0 + 60, signature: await phone.signed("log", T0 + 60) });
  assert.ok("entries" in read);
  assert.deepEqual(read.entries.map((e) => e.type), ["refusal", "consent", "question", "consent"]);
  assert.equal(details(read.entries[2]).queryId, query.queryId);
  for (const entry of read.entries) {
    assert.equal(await isRecorded(entry, read.head), true);
    assert.equal(entry.phone?.deviceId, phone.deviceId);
  }
  const as = async (request: Partial<{ deviceId: string; time: number; signature: string }>) => {
    const answer = await w.server.phoneLog({ deviceId: phone.deviceId, time: T0 + 60, signature: await phone.signed("log", T0 + 60), ...request });
    return "reason" in answer ? answer.reason : "ok";
  };
  assert.equal(await as({}), "ok");
  assert.equal(await as({ signature: await phone.signed("data", T0 + 60) }), "bad-signature");
  assert.equal(await as({ signature: await phone.inboxSignature(T0 + 60) }), "bad-signature");
  assert.equal(await as({ time: T0 - 1, signature: await phone.signed("log", T0 - 1) }), "stale-request");
  assert.equal(await as({ deviceId: "nobody" }), "unknown-device");
});

// ---------------- whose entries they are ----------------

test("the log names a phone only by a salted hash, another one in every entry", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  await asked(w, phone.deviceId);
  await asked(w, phone.deviceId, { tStart: T0 + 70 });
  const log = await w.server.audit();
  const about = log.filter((e) => e.phone);
  assert.equal(about.length, 3);
  for (const entry of log) assert.ok(!entry.details.includes(phone.deviceId), entry.type);
  assert.equal(new Set(about.map((e) => details(e).phone)).size, 3);
  assert.equal((await verifyAudit(log)).ok, true);
  const claimed = log.map((e) => (e.phone ? { ...e, phone: { ...e.phone, deviceId: "somebody-else" } } : e));
  assert.deepEqual(await verifyAudit(claimed), { ok: false, brokenAt: about[0].seq }, "the server can't put an entry on another phone");
});

// ---------------- a receipt, later ----------------

test("a receipt's head is looked up in this server's log as it is today", async () => {
  const w = await world();
  const { key, head } = await w.server.log();
  await registeredPhone(w.server);
  w.at(T0 + 3600);
  const today = await w.server.log(head.size);
  assert.equal(await logNow(head, today, key, T0 + 3600), "same", "it only grew");
  assert.equal(await logNow(head, { ...today, growth: null }, key, T0 + 3600), "changed", "the server can't show that it only grew");
  assert.equal(await logNow(head, today, (await makeLogKey()).publicKey, T0 + 3600), "elsewhere", "the receipt's rules name another log");
  assert.equal(await logNow(head, today, undefined, T0 + 3600), "elsewhere");
  assert.equal(await logNow(head, today, key, T0 + 9000), "unclear", "the server's newest signature is old");
  assert.equal(await logNow(head, { ...today, head: { ...today.head, size: 99 } }, key, T0 + 3600), "unclear", "its signature doesn't match");
});
