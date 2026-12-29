// Webhooks: a message to a verifier's own system when one of its questions has ended. What is
// in it and when it is written, how it is signed, how often it is tried, and where it may go.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { buildApp } from "../apps/api/src/app.ts";
import { settingsFrom, SettingsProblem } from "../apps/api/src/config.ts";
import { Hooks } from "../apps/api/src/hooks.ts";
import { isPublic, post } from "../apps/api/src/post.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import { newHookSecret, readHook, RETRY_AFTER, signHook, type HookEvent } from "../packages/core/src/hooks.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { prove, shutdown } from "../packages/core/src/zk.ts";
import { DAY, openOffice, questionFrom, SITE, T0 } from "./helpers.ts";
import { asked, insideThenAsked, VERIFIER } from "./site.ts";

after(shutdown);

const URL_A = "https://hr.example/queryguard";

// ---------------- the signature ----------------

test("a message is signed the way Standard Webhooks says", async () => {
  // The example its libraries are tested with.
  const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
  const headers = await signHook(secret, "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}');
  assert.deepEqual(headers, {
    "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
    "webhook-timestamp": "1614265330",
    "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  });
});

test("only the message that was signed is read, with its own secret, and within five minutes", async () => {
  const secret = newHookSecret();
  assert.match(secret, /^whsec_[A-Za-z0-9+/]{43}=$/);
  assert.notEqual(newHookSecret(), secret);
  const body = JSON.stringify({ type: "test", timestamp: "2026-12-29T10:00:00Z", data: {} } satisfies HookEvent);
  const headers = await signHook(secret, "msg_1", T0, body);
  const read = (change: { secret?: string; body?: string; now?: number; headers?: Record<string, string> } = {}) =>
    readHook({ secret: change.secret ?? secret, headers: { ...headers, ...change.headers }, body: change.body ?? body, now: change.now ?? T0 });

  assert.deepEqual(await read(), { ok: true, id: "msg_1", event: JSON.parse(body) });
  assert.equal((await read({ now: T0 + 300 })).ok, true);
  assert.equal((await read({ headers: { "webhook-signature": `v1,AAAA ${headers["webhook-signature"]}` } })).ok, true, "one of several signatures is enough");
  const reasons = await Promise.all([
    read({ secret: newHookSecret() }),
    read({ secret: "not a secret" }),
    read({ secret: "whsec_QUJD" }), // three bytes: anybody could guess it
    read({ body: body.replace("test", "tEst") }),
    read({ headers: { "webhook-id": "msg_2" } }),
    read({ now: T0 + 301 }),
    read({ now: T0 - 301 }),
    read({ headers: { "webhook-timestamp": `${T0 + 1}` } }),
    read({ headers: { "webhook-signature": headers["webhook-signature"].replace("v1,", "v2,") } }),
    read({ headers: { "webhook-signature": "" } }),
  ]);
  assert.deepEqual(reasons.map((r) => (r.ok ? "read" : r.reason)), ["signature", "secret", "secret", "signature", "signature", "time", "time", "signature", "signature", "signature"]);
  const missing = await readHook({ secret, headers: {}, body, now: T0 });
  assert.deepEqual(missing, { ok: false, reason: "headers" });
  // Node gives a request's headers in lower case, and the browser's kind of request has a get().
  assert.equal((await readHook({ secret, headers: new Headers(headers), body, now: T0 })).ok, true);
});

// ---------------- what is told, and when ----------------

// What is waiting to be sent, as it will be.
const waiting = (db: DatabaseSync) => (db.prepare("SELECT body FROM deliveries ORDER BY rowid").all() as { body: string }[]).map((d) => JSON.parse(d.body) as HookEvent);
const iso = (time: number) => new Date(time * 1000).toISOString().replace(".000Z", "Z");

test("a verifier with a webhook is told how each question ended, and nothing about the phone", async () => {
  const w = await insideThenAsked();
  const store = new SqliteStore(w.db);
  await store.setHook({ verifierId: VERIFIER, url: URL_A, secret: newHookSecret() }, T0 + 400);

  assert.equal((await w.server.respond(await w.phone.respond(w.query, SITE))).ok, true);
  const event = { type: "question.ended", timestamp: iso(T0 + 400), data: { queryId: w.query.queryId, state: "proved" } };
  assert.deepEqual(waiting(w.db), [event]);

  // One that the phone's owner cuts short by taking back the permission.
  w.at(T0 + 500);
  const second = await asked(w, w.phone.deviceId);
  assert.deepEqual(await w.server.setConsent(await w.phone.consent(VERIFIER, "revoke", T0 + 500)), { ok: true });
  assert.deepEqual(waiting(w.db)[1], { type: "question.ended", timestamp: iso(T0 + 500), data: { queryId: second.queryId, state: "no-proof" } });

  // And one that runs out: at the moment it did, whenever that is noticed.
  assert.deepEqual(await w.server.setConsent(await w.phone.consent(VERIFIER, "grant", T0 + 501)), { ok: true });
  const third = await asked(w, w.phone.deviceId);
  w.at(T0 + 1500);
  await store.settle(T0 + 1500);
  assert.deepEqual(waiting(w.db)[2], { type: "question.ended", timestamp: iso(third.expiresAt), data: { queryId: third.queryId, state: "no-proof" } });
  assert.equal(waiting(w.db).length, 3);
});

// A server whose verifiers ask one phone that has nothing to prove with.
async function quietWorld(policy: Parameters<typeof openOffice>[1] = {}) {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const store = new SqliteStore(db);
  const server = new Server({ now: () => clock, store });
  const office = await openOffice(server, policy);
  const desk = await office.hire("payroll");
  const phone = await ProverDevice.create(prove);
  await server.registerDevice(phone.publicKey);
  assert.deepEqual(await server.setConsent(await phone.consent("payroll", "grant", T0)), { ok: true });
  const ask = async () => {
    const question = await questionFrom(desk, phone.deviceId, clock, { tStart: clock - 240, tEnd: clock - 60 });
    assert.deepEqual(await server.ask(question), { ok: true });
    return question;
  };
  return { db, store, server, office, desk, phone, ask, at: (t: number) => void (clock = t), now: () => clock };
}

test("a quiet no proof is told only when the question runs out, like silence", async () => {
  const w = await quietWorld({ policy: { refusals: "uniform" } });
  await w.store.setHook({ verifierId: "payroll", url: URL_A, secret: newHookSecret() }, T0);
  const question = await w.ask();
  const declined = await w.phone.decline(question.queryId);
  assert.equal((await w.server.respond(declined)).ok, true);
  await w.store.settle(question.expiresAt);
  assert.deepEqual(waiting(w.db), [], "or the time of the message would give it away");
  await w.store.settle(question.expiresAt + 1);
  assert.deepEqual(waiting(w.db).map((e) => [e.timestamp, e.data]), [[iso(question.expiresAt), { queryId: question.queryId, state: "no-proof" }]]);
});

test("without a webhook nothing is written, and neither is what another verifier asked", async () => {
  const w = await quietWorld();
  await w.ask();
  w.at(T0 + 601);
  await w.store.settle(T0 + 601);
  assert.deepEqual(waiting(w.db), []);
  await w.office.hire("security");
  await w.store.setHook({ verifierId: "security", url: URL_A, secret: newHookSecret() }, T0 + 601);
  await w.ask();
  await w.store.settle(T0 + 1300);
  assert.deepEqual(waiting(w.db), []);
});

test("closing an account takes its webhook away, with what was waiting", async () => {
  const w = await quietWorld();
  await w.store.setHook({ verifierId: "payroll", url: URL_A, secret: newHookSecret() }, T0);
  await w.ask();
  await w.store.settle(T0 + 601);
  assert.equal(waiting(w.db).length, 1);
  await w.server.closeVerifier("payroll");
  assert.equal(await w.store.hook("payroll"), undefined);
  assert.deepEqual(waiting(w.db), []);
});

// ---------------- sending ----------------

// Another company's system: it answers what `answer` says, and remembers what came.
async function receiver() {
  const came: { headers: IncomingHttpHeaders; body: string }[] = [];
  const it = { answer: 200, came, url: "", atOnce: 0, most: 0, close: () => new Promise<void>((done) => web.close(() => done())) };
  const web = createServer((request, response) => {
    it.most = Math.max(it.most, ++it.atOnce);
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      came.push({ headers: request.headers, body });
      setTimeout(() => {
        it.atOnce -= 1;
        response.writeHead(it.answer, { location: "http://localhost/elsewhere" }).end("thanks");
      }, 5);
    });
  });
  await new Promise<void>((ready) => web.listen(0, "127.0.0.1", ready));
  it.url = `http://localhost:${(web.address() as AddressInfo).port}/hook`;
  after(it.close);
  return it;
}

async function sending(questions = 1) {
  const w = await quietWorld({ policy: { budget: 200 } });
  const there = await receiver();
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["localhost"], spread: 0 });
  const set = await hooks.set("payroll", there.url);
  assert.ok(set.ok);
  for (let i = 0; i < questions; i++) await w.ask();
  w.at(T0 + 601);
  return { ...w, there, hooks, secret: set.secret };
}

test("what is due is sent, signed, and only once", async () => {
  const { hooks, there, secret, now, db } = await sending();
  await hooks.tick();
  assert.equal(there.came.length, 1);
  const [{ headers, body }] = there.came;
  assert.equal(headers["content-type"], "application/json");
  assert.match(headers["user-agent"]!, /^QueryGuard/);
  const read = await readHook({ secret, headers: headers as Record<string, string>, body, now: now() });
  assert.ok(read.ok && read.event.type === "question.ended");
  assert.equal(headers["webhook-id"], read.id);
  await hooks.tick();
  assert.equal(there.came.length, 1);
  assert.deepEqual(waiting(db), []);
  const seen = await hooks.view("payroll");
  assert.deepEqual([seen?.lastAt, seen?.lastResult, seen?.failingSince, seen?.waiting], [T0 + 601, "200", null, 0]);
});

test("one that didn't get through is tried again later and later, under the same id, and then given up", async () => {
  const { hooks, there, at, now, db } = await sending();
  there.answer = 500;
  await hooks.tick();
  let tries = 1;
  for (const wait of RETRY_AFTER) {
    at(now() + wait - 1);
    await hooks.tick();
    assert.equal(there.came.length, tries, `not before ${wait} s`);
    at(now() + 1);
    await hooks.tick();
    assert.equal(there.came.length, ++tries);
  }
  assert.equal(new Set(there.came.map((c) => c.headers["webhook-id"])).size, 1);
  assert.equal(new Set(there.came.map((c) => c.headers["webhook-timestamp"])).size, tries, "signed anew each time, or it would be too old");
  assert.deepEqual(waiting(db), []);
  assert.ok(RETRY_AFTER.reduce((a, b) => a + b) > 3 * DAY, "a weekend away loses nothing");
  const seen = await hooks.view("payroll");
  assert.deepEqual([seen?.lastResult, seen?.failingSince, seen?.stoppedAt], ["500", T0 + 601, null]);
});

test("only a 2xx counts, and nobody is sent on to another address", async () => {
  for (const answer of [301, 307, 404, 204]) {
    const { hooks, there } = await sending();
    there.answer = answer;
    await hooks.tick();
    assert.equal((await hooks.view("payroll"))?.waiting, answer === 204 ? 0 : 1, `${answer}`);
    assert.equal(there.came.length, 1);
    }
});

test("a system that is down gets one message at a time, and all of them once it is back", async () => {
  const { hooks, there, at, now } = await sending(30);
  there.answer = 503;
  await hooks.tick();
  await hooks.tick();
  const before = there.came.length;
  assert.ok(before <= 5, `${before} tries while it was down`);
  there.answer = 200;
  at(now() + 5);
  await hooks.tick();
  assert.equal((await hooks.view("payroll"))?.waiting, 0);
  assert.equal(new Set(there.came.slice(before).map((c) => c.headers["webhook-id"])).size, 30);
  assert.ok(there.most > 1 && there.most <= 4, `${there.most} at once`);
});

test("after five days in which nothing got through, or when the other side says so, it stops", async () => {
  const w = await sending();
  w.there.answer = 500;
  await w.hooks.tick();
  for (const wait of RETRY_AFTER.slice(0, -1)) {
    w.at(w.now() + wait);
    await w.hooks.tick();
  }
  // After the fifth day, a younger message that has tries left, and then the last try of the first.
  await w.ask();
  w.at(T0 + 601 + 5 * DAY);
  await w.hooks.tick();
  assert.equal((await w.hooks.view("payroll"))?.stoppedAt, null);
  await w.hooks.tick();
  const stopped = await w.hooks.view("payroll");
  assert.deepEqual([stopped?.stoppedAt, stopped?.waiting], [T0 + 601 + 5 * DAY, 0]);
  await w.ask();
  w.at(w.now() + 700);
  await w.hooks.tick();
  assert.equal((await w.hooks.view("payroll"))?.waiting, 0, "nothing piles up while it is stopped");
  // So does a test message that gets through, and setting it again.
  await w.hooks.test("payroll");
  assert.equal((await w.hooks.view("payroll"))?.stoppedAt, T0 + 601 + 5 * DAY, "still down");
  w.there.answer = 200;
  await w.hooks.test("payroll");
  assert.equal((await w.hooks.view("payroll"))?.stoppedAt, null);
  w.there.answer = 410;
  await w.hooks.test("payroll");
  assert.equal((await w.hooks.view("payroll"))?.stoppedAt, w.now());
  w.there.answer = 200;
  await w.hooks.set("payroll", w.there.url);
  assert.deepEqual([(await w.hooks.view("payroll"))?.stoppedAt, (await w.hooks.view("payroll"))?.failingSince], [null, null]);

  const gone = await sending(3);
  gone.there.answer = 410;
  await gone.hooks.tick();
  const view = await gone.hooks.view("payroll");
  assert.deepEqual([view?.stoppedAt, view?.waiting, view?.lastResult], [T0 + 601, 0, "410"]);
});

test("once a system is back, it gets everything at once, however long the next try was away", async () => {
  const w = await sending(3);
  w.there.answer = 500;
  // Each has been tried a few times, so its next try is hours away.
  for (let i = 0; i < 20; i++) {
    await w.hooks.tick();
    w.at(w.now() + 600);
  }
  const until = (w.db.prepare("SELECT MAX(next_at) AS t FROM deliveries").get() as { t: number }).t;
  assert.ok(until - w.now() > 3600, `${until - w.now()} s away`);
  w.there.answer = 200;
  await w.hooks.test("payroll");
  await w.hooks.tick();
  assert.equal((await w.hooks.view("payroll"))?.waiting, 0);
});

test("a slow system holds up nobody else", async () => {
  const w = await quietWorld();
  const [slow, quick] = [await receiver(), await receiver()];
  const other = await w.office.hire("security");
  assert.deepEqual(await w.server.setConsent(await w.phone.consent("security", "grant", T0)), { ok: true });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const send: typeof post = async (url, headers, body, options) => {
    if (url === slow.url) await held;
    return post(url, headers, body, options);
  };
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["localhost"], spread: 0, send });
  await hooks.set("payroll", slow.url);
  await hooks.set("security", quick.url);
  await w.ask();
  assert.deepEqual(await w.server.ask(await questionFrom(other, w.phone.deviceId, T0)), { ok: true });
  w.at(T0 + 601);
  const both = hooks.tick();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([slow.came.length, quick.came.length], [0, 1]);
  await hooks.tick(); // the slow one is still at it, and isn't sent the same twice
  release();
  await both;
  assert.deepEqual([slow.came.length, quick.came.length], [1, 1]);
});

test("a new address gets what is waiting, and a result from the old one says nothing about it", async () => {
  const w = await sending();
  const next = await receiver();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const send: typeof post = async (url, headers, body, options) => {
    if (url === w.there.url) await held;
    return url === w.there.url ? "500" : post(url, headers, body, options);
  };
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["localhost"], spread: 0, send });
  const under = hooks.tick();
  await new Promise((r) => setTimeout(r, 20));
  await hooks.set("payroll", next.url);
  release();
  await under;
  assert.equal((await hooks.view("payroll"))?.failingSince, null);
  w.at(w.now() + 5);
  await hooks.tick();
  assert.equal(next.came.length, 1);
});

test("a test message goes out at once, and says what came back", async () => {
  const w = await sending(0);
  assert.equal(await w.hooks.test("payroll"), "200");
  assert.deepEqual(JSON.parse(w.there.came[0].body), { type: "test", timestamp: iso(T0 + 601), data: {} });
  w.there.answer = 401;
  assert.equal(await w.hooks.test("payroll"), "401");
  assert.equal((await w.hooks.view("payroll"))?.lastResult, "401");
  assert.equal(await w.hooks.test("security"), undefined, "no webhook, nothing to test");
  await w.there.close();
  assert.equal(await w.hooks.test("payroll"), "unreachable");
});

test("while the server stops, what is under way is finished first", async () => {
  const w = await sending();
  w.hooks.start(5);
  while (w.there.atOnce === 0 && w.there.came.length === 0) await new Promise((r) => setTimeout(r, 2));
  await w.hooks.stop();
  assert.equal(waiting(w.db).length, 0);
  await w.ask();
  w.at(w.now() + 700);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.there.came.length, 1, "and nothing new is begun");
});

test("a system that never answers holds up the server's end for a moment only, and gets the message again after the start", async () => {
  const w = await sending();
  const send: typeof post = () => new Promise(() => {});
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["localhost"], spread: 0, send });
  void hooks.tick();
  await new Promise((r) => setTimeout(r, 20));
  const before = performance.now();
  await hooks.stop(50);
  assert.ok(performance.now() - before < 1000);
  await w.hooks.tick();
  assert.equal(w.there.came.length, 1);
});

test("what goes wrong in the background is told, once until it is right again", async () => {
  const w = await quietWorld();
  const said: string[] = [];
  let broken = true;
  const store = Object.assign(Object.create(w.store) as SqliteStore, {
    settle: async () => {
      if (broken) throw new Error("the disk is full");
    },
    hooksDue: async () => [],
  });
  const hooks = new Hooks({ store, now: w.now, say: (line) => said.push(line) });
  hooks.start(5);
  const wait = () => new Promise((r) => setTimeout(r, 60));
  await wait();
  assert.equal(said.length, 1);
  assert.match(said[0], /webhooks.*the disk is full/i);
  broken = false;
  await wait();
  broken = true;
  await wait();
  await hooks.stop();
  assert.equal(said.length, 2);
});

// ---------------- where it may go ----------------

test("only public addresses are public", () => {
  for (const address of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2a00:1450:4001:830::200e"]) assert.equal(isPublic(address), true, address);
  for (const address of [
    "127.0.0.1", "127.8.8.8", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2001:db8::1", "2002:7f00:1::", "2001::1", "not an address",
  ]) assert.equal(isPublic(address), false, address);
});

test("a webhook goes to a public address over HTTPS, or to a computer the settings name", async () => {
  const w = await quietWorld();
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["hr.internal", "10.0.0.5"] });
  const set = async (url: string) => {
    const r = await hooks.set("payroll", url);
    return r.ok ? "ok" : r.reason;
  };
  for (const url of ["https://hr.example/hook?x=1", "https://hr.example:8443/", "https://8.8.8.8/hook", "http://hr.internal/hook", "https://hr.internal:8080/", "http://10.0.0.5/", "http://HR.internal/"]) assert.equal(await set(url), "ok", url);
  for (const [url, reason] of [
    ["http://hr.example/hook", "not-https"],
    ["ftp://hr.example/", "not-https"],
    ["hr.example/hook", "bad-address"],
    ["", "bad-address"],
    ["https://name:secret@hr.example/", "bad-address"],
    [`https://hr.example/${"x".repeat(500)}`, "bad-address"],
    ["https://localhost/hook", "private-address"],
    ["https://127.0.0.1/hook", "private-address"],
    ["https://2130706433/", "private-address"],
    ["https://0x7f.1/", "private-address"],
    ["https://[::1]/", "private-address"],
    ["https://[::ffff:10.0.0.1]/", "private-address"],
    ["https://192.168.1.10/", "private-address"],
    ["https://10.0.0.6/", "private-address"],
  ]) assert.equal(await set(url), reason, url);
});

test("a name that leads to a private address is refused when it is looked up", async () => {
  const there = await receiver();
  const { port } = new URL(there.url);
  const at = (addresses: string[]) => (_host: string) => Promise.resolve(addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
  const headers = await signHook(newHookSecret(), "msg_1", T0, "{}");
  const send = (addresses: string[], ownHosts: string[] = []) => post(`http://hr.example:${port}/hook`, headers, "{}", { ownHosts, resolve: at(addresses) });
  assert.equal(await send(["127.0.0.1"]), "private-address");
  assert.equal(await send(["8.8.8.8", "10.0.0.1"]), "private-address", "any of them");
  assert.equal(await post(`http://127.0.0.1:${port}/hook`, headers, "{}"), "private-address", "an address in numbers isn't looked up at all");
  assert.equal(there.came.length, 0);
  assert.equal(await send(["127.0.0.1"], ["hr.example"]), "200");
});

test("what went wrong is told apart", async () => {
  const headers = await signHook(newHookSecret(), "msg_1", T0, "{}");
  const failing = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));
  assert.equal(await post("https://hr.example/", headers, "{}", { resolve: failing("ENOTFOUND") }), "unknown-host");
  // Something that takes the message and never answers.
  const silent = createServer(() => {});
  await new Promise<void>((ready) => silent.listen(0, "127.0.0.1", ready));
  const { port } = silent.address() as AddressInfo;
  const began = performance.now();
  assert.equal(await post(`http://localhost:${port}/`, headers, "{}", { ownHosts: ["localhost"], timeout: 50 }), "timeout");
  assert.ok(performance.now() - began < 5000, "after the time it was given");
  // Speaking HTTPS to something that doesn't.
  assert.equal(await post(`https://localhost:${port}/`, headers, "{}", { ownHosts: ["localhost"], timeout: 2000 }), "unreachable");
  silent.closeAllConnections();
  await new Promise((done) => silent.close(done));
  // An answer that is no answer to a message, and none at all.
  for (const answer of ["HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n", ""]) {
    const odd = createNetServer((socket) => socket.on("error", () => {}).once("data", () => socket.end(answer)));
    await new Promise<void>((ready) => odd.listen(0, "127.0.0.1", ready));
    after(() => odd.close());
    const sent = post(`http://localhost:${(odd.address() as AddressInfo).port}/`, headers, "{}", { ownHosts: ["localhost"], timeout: 2000 });
    assert.equal(await Promise.race([sent, new Promise((r) => setTimeout(r, 1000, "nothing"))]), "unreachable");
  }
});

test("QG_HOOK_HOSTS names the computers on the server's own network that webhooks may go to", () => {
  assert.deepEqual(settingsFrom({}).hookHosts, []);
  assert.deepEqual(settingsFrom({ QG_HOOK_HOSTS: "hr.internal, 10.0.0.5,LOCALHOST" }).hookHosts, ["hr.internal", "10.0.0.5", "localhost"]);
  for (const wrong of ["*", "http://hr.internal", "hr.internal:8080", "10.0.0.0/8", "a b"]) {
    assert.throws(() => settingsFrom({ QG_HOOK_HOSTS: wrong }), (e) => e instanceof SettingsProblem && /QG_HOOK_HOSTS/.test(e.problems[0]), wrong);
  }
});

// ---------------- over HTTP ----------------

test("a verifier sets its webhook with its token, sees how it is doing, and takes it away", async () => {
  const w = await quietWorld();
  const there = await receiver();
  const hooks = new Hooks({ store: w.store, now: w.now, ownHosts: ["localhost"], spread: 0 });
  const app = buildApp({ server: w.server, hooks });
  const call = async (method: "GET" | "PUT" | "DELETE" | "POST", url: string, payload?: object, token = w.desk.token) => {
    const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
    return { status: r.statusCode, body: r.json() };
  };
  assert.deepEqual(await call("GET", "/api/hook"), { status: 200, body: { hook: null } });
  assert.equal((await call("GET", "/api/hook", undefined, "wrong")).status, 401);
  assert.deepEqual(await call("PUT", "/api/hook", { url: "http://hr.example/" }), { status: 400, body: { ok: false, reason: "not-https" } });
  assert.equal((await call("PUT", "/api/hook", { url: there.url, more: 1 })).status, 400);
  assert.equal((await call("POST", "/api/hook/test")).status, 404);

  const { status, body } = await call("PUT", "/api/hook", { url: there.url });
  assert.equal(status, 200);
  assert.match(body.secret, /^whsec_/);
  const hook = { url: there.url, madeAt: T0, lastAt: null, lastResult: null, failingSince: null, stoppedAt: null, waiting: 0 };
  assert.deepEqual(body.hook, hook);
  assert.deepEqual((await call("GET", "/api/hook")).body, { hook }, "the secret is told only once");
  assert.deepEqual((await call("POST", "/api/hook/test")).body, { result: "200" });
  const other = await w.office.hire("security");
  assert.deepEqual((await call("GET", "/api/hook", undefined, other.token)).body, { hook: null });

  assert.deepEqual(await call("DELETE", "/api/hook"), { status: 200, body: { ok: true } });
  assert.deepEqual((await call("GET", "/api/hook")).body, { hook: null });

  // A server that can't send any says so by not having the address.
  const without = buildApp({ server: w.server });
  assert.equal((await without.inject({ url: "/api/hook", headers: { authorization: `Bearer ${w.desk.token}` } })).statusCode, 404);
});
