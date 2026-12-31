// Reading one's own part of the server's log, as the phone app and the dashboard do every
// few minutes: everything the reader knows about has to be in it, and it may only grow.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { makeLogKey, signHead } from "../packages/core/src/logbook.ts";
import { OWN_ENTRIES, readOwnLog, type OwnLogJson, type Seen } from "../packages/core/src/log.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { SITE, T0 } from "./helpers.ts";
import { asked, BANDRA, insideThenAsked, registeredPhone, VERIFIER, world, type World } from "./site.ts";

after(shutdown);

type Phone = Awaited<ReturnType<typeof registeredPhone>>;

const phoneLog = async (w: World, phone: Phone, since?: number): Promise<OwnLogJson> => {
  const time = w.server.now();
  const log = await w.server.phoneLog({ deviceId: phone.deviceId, time, signature: await phone.signed("log", time) }, since);
  assert.ok("entries" in log, JSON.stringify(log));
  return structuredClone(log);
};

// A phone that read its log when it started, and answered a question since then.
async function answered() {
  const w = await insideThenAsked();
  const logKey = await w.server.logKey();
  const first = await readOwnLog(await phoneLog(w, w.phone), { logKey, now: w.server.now(), questions: [] });
  assert.equal(first.reading.problem, null);
  w.at(T0 + 410);
  assert.equal((await w.server.respond(await w.phone.respond(w.query, SITE))).ok, true);
  const questions = [{ queryId: w.query.queryId, time: T0 + 410 }];
  return { ...w, logKey, seen: first.seen!, questions };
}

test("a phone finds everything it had to do with in its part of the log", async () => {
  const { server, phone, at, logKey, seen, questions, ...w } = await answered();
  assert.equal(seen.since, T0 + 400);
  at(T0 + 470);
  const { reading, seen: next } = await readOwnLog(await phoneLog({ server, at, ...w }, phone, seen.head.size), { seen, logKey, now: T0 + 470, questions });
  assert.deepEqual(reading.entries.map((e) => e.type), ["answer", "question", "consent"]);
  assert.deepEqual({ ...reading, entries: [], head: reading.head!.time }, { at: T0 + 470, since: T0 + 400, key: logKey, head: T0 + 470, entries: [], waiting: 0, problem: null, wrong: [], missing: [], heads: null });
  assert.deepEqual([next!.head, next!.since], [reading.head, T0 + 400], "to go on from the next time");
});

test("what came after the last signature waits for the next one, and isn't called wrong", async () => {
  const { phone, logKey, seen, questions, ...w } = await answered();
  w.at(T0 + 420);
  const { reading } = await readOwnLog(await phoneLog(w as World, phone, seen.head.size), { seen, logKey, now: T0 + 420, questions });
  assert.deepEqual([reading.problem, reading.waiting, reading.head!.time], [null, 1, T0 + 400]);
});

test("an entry that says something else than the signed log is found", async () => {
  const { phone, logKey, seen, questions, ...w } = await answered();
  w.at(T0 + 470);
  const log = await phoneLog(w as World, phone, seen.head.size);
  const read = (entries: OwnLogJson["entries"]) => readOwnLog({ ...log, entries }, { seen, logKey, now: T0 + 470, questions });
  const [answer, question, consent] = log.entries;
  const said = await read([{ ...answer, details: answer.details.replace("proved", "no-proof") }, question, consent]);
  assert.deepEqual([said.reading.problem, said.reading.wrong], ["changed", [answer.seq]]);
  const moved = await read([answer, { ...question, time: question.time - 60 }, { ...consent, path: answer.path }]);
  assert.deepEqual([moved.reading.problem, moved.reading.wrong], ["changed", [question.seq, consent.seq]]);
  assert.deepEqual(said.seen!.head, log.head, "the log itself is still the one seen before");
});

test("a question the phone answered can't be left out of the log it is shown", async () => {
  const { phone, logKey, seen, questions, ...w } = await answered();
  w.at(T0 + 470);
  const log = await phoneLog(w as World, phone, seen.head.size);
  const without = { ...log, entries: log.entries.filter((e) => e.type !== "question") };
  const { reading } = await readOwnLog(without, { seen, logKey, now: T0 + 470, questions });
  assert.deepEqual([reading.problem, reading.missing], ["missing", questions.map((q) => q.queryId)]);

  // Nobody can say that of a question from before this log was followed, or of one older than what is listed.
  const later: Seen = { ...seen, since: T0 + 411 };
  assert.equal((await readOwnLog(without, { seen: later, logKey, now: T0 + 470, questions })).reading.problem, null);
  const full = { ...log, entries: Array.from({ length: OWN_ENTRIES }, () => log.entries[0]) };
  assert.equal((await readOwnLog(full, { seen, logKey, now: T0 + 470, questions })).reading.problem, null);
  const recent = [...questions, { queryId: "asked just now", time: T0 + 5000 }];
  assert.deepEqual((await readOwnLog(full, { seen, logKey, now: T0 + 470, questions: recent })).reading.missing, ["asked just now"]);
});

test("a log that was rewritten gives itself away, with both of its signatures to show for it", async () => {
  const { phone, seen, questions, ...w } = await answered();
  w.at(T0 + 470);
  const log = await phoneLog(w as World, phone, seen.head.size);
  // The same server, with its own key, signs a log that leaves something out.
  const own = await makeLogKey();
  const before: Seen = { key: own.publicKey, since: T0 + 400, head: await signHead(own.privateKey, seen.head) };
  const rewritten = { ...log, key: own.publicKey, head: await signHead(own.privateKey, { ...log.head, root: log.entries[0].hash }) };
  const { reading, seen: kept } = await readOwnLog(rewritten, { seen: before, logKey: own.publicKey, now: T0 + 470, questions });
  assert.equal(reading.problem, "rewritten");
  assert.deepEqual(reading.heads, [before.head, rewritten.head]);
  assert.deepEqual(kept, before, "the one seen before stays, so the next reading finds the same");
});

test("without the log's key in the rules, or with another one, nothing is checked", async () => {
  const { phone, seen, logKey, questions, ...w } = await answered();
  w.at(T0 + 470);
  const log = await phoneLog(w as World, phone, seen.head.size);
  const unnamed = await readOwnLog(log, { seen, logKey: undefined, now: T0 + 470, questions });
  assert.deepEqual([unnamed.reading.problem, unnamed.reading.entries.length, unnamed.reading.missing], ["no-key", 3, []]);
  const other = await readOwnLog(log, { seen, logKey: (await makeLogKey()).publicKey, now: T0 + 470, questions });
  assert.equal(other.reading.problem, "other-key");
  assert.deepEqual([unnamed.seen, other.seen], [seen, seen]);
  assert.equal(logKey, log.key);

  // Rules that name another key are about another log, which is followed from now on.
  const own = await makeLogKey();
  const moved = await readOwnLog(
    { key: own.publicKey, head: await signHead(own.privateKey, { ...log.head, size: 1 }), growth: null, entries: [] },
    { seen, logKey: own.publicKey, now: T0 + 470, questions },
  );
  assert.deepEqual([moved.reading.problem, moved.reading.since, moved.seen!.head.size], [null, T0 + 470, 1]);
});

test("a verifier reads its own part the same way, with what was asked and turned away", async () => {
  const w = await world();
  const phone = await registeredPhone(w.server);
  const logKey = await w.server.logKey();
  const { seen } = await readOwnLog(structuredClone(await w.server.auditOf(VERIFIER)), { logKey, now: T0, questions: [] });
  const query = await asked(w, phone.deviceId, { zone: BANDRA });
  w.at(T0 + 60);
  const { reading } = await readOwnLog(structuredClone(await w.server.auditOf(VERIFIER, seen!.head.size)), {
    seen,
    logKey,
    now: T0 + 60,
    questions: [{ queryId: query.queryId, time: T0 }],
  });
  assert.deepEqual([reading.problem, reading.entries.map((e) => e.type)], [null, ["question", "consent"]]);
});
