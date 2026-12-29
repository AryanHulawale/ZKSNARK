// The library that programs use (packages/client): asking, waiting, and what it makes of an
// answer, against a real server with phones that make real proofs.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { checkReceipt, QueryGuardError, readHook, type Answer, type Headcount } from "../packages/client/src/client.ts";
import { fingerprint } from "../packages/core/src/device.ts";
import { inviteFrom, takeUp } from "../packages/core/src/invite.ts";
import { newKeyText } from "../packages/core/src/keyText.ts";
import { ProverDevice } from "../packages/core/src/prover.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { prove, shutdown } from "../packages/core/src/zk.ts";
import { DAY, PURPOSE, SITE, T0 } from "./helpers.ts";
import { date, PROGRAM, running } from "./program.ts";
import { COLABA } from "./site.ts";

after(shutdown);

type Fetch = typeof fetch;

const ABOUT = { zone: "site-a", from: date(T0 + 60), to: date(T0 + 240) };

const reasonOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof QueryGuardError, `${error}`);
    assert.ok(error.message.length > 10 && /[.!]$/.test(error.message), error.message);
    return error.reason;
  }
  return "nothing went wrong";
};

test("a program sends in its key, and can ask once the admin has approved it", async () => {
  const w = await running({ approved: false });
  const { guard } = w;
  assert.deepEqual(await guard.account(), { id: PROGRAM, name: "HR system", organisation: "Site A", key: null, approvedUntil: null, purposes: [] });
  assert.equal(await guard.submitKey(), await fingerprint(w.publicKey), "what the admin compares");
  assert.equal((await guard.account()).key, await fingerprint(w.publicKey));
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  assert.equal(await reasonOf(guard.ask({ phone: phone.deviceId, ...ABOUT })), "no-rules");
  await w.office.publish();
  assert.equal(await reasonOf(guard.ask({ phone: phone.deviceId, ...ABOUT })), "not-approved");
  await w.approve();
  const { approvedUntil, purposes } = await guard.account();
  assert.deepEqual([approvedUntil, purposes], [date(T0 + 400 + 365 * DAY), [PURPOSE]]);
  const asked = await guard.ask({ phone: phone.deviceId, ...ABOUT });
  assert.deepEqual([asked.state, asked.phone, asked.until], ["waiting", phone.deviceId, date(T0 + 1000)]);

  // The approval is for that key: a new one waits for the admin again.
  const renewed = w.client({ key: await newKeyText() });
  await renewed.submitKey();
  const account = await renewed.account();
  assert.deepEqual([account.approvedUntil, account.purposes], [null, []]);
});

test("rules whose signature doesn't match aren't used", async () => {
  const w = await running();
  const changed = w.client({
    fetch: (async (url: string, init) => {
      const response = await fetch(url, init);
      if (!url.endsWith("/api/registry")) return response;
      const rules = (await response.json()) as { registry: { issuedAt: number } };
      return Response.json({ ...rules, registry: { ...rules.registry, issuedAt: rules.registry.issuedAt - 1 } });
    }) as Fetch,
  });
  assert.equal(await reasonOf(changed.rules()), "bad-rules");
});

test("a program that asks for a lot at once doesn't flood the server", async () => {
  const w = await running();
  let [now, most, sent] = [0, 0, 0];
  const guard = w.client({
    fetch: (async (url: string, init) => {
      [now, sent] = [now + 1, sent + 1];
      most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 5));
      return fetch(url, init).finally(() => (now -= 1));
    }) as Fetch,
  });
  await Promise.allSettled(Array.from({ length: 60 }, (_, i) => guard.answer(`none-${i}`)));
  assert.ok(sent >= 60);
  assert.equal(most, 16);
});

test("the rules: who signs them, the zones, and the limits", async () => {
  const w = await running();
  const rules = await w.guard.rules();
  assert.equal(rules.admin, await fingerprint(w.office.authorizer.publicKey));
  assert.equal(rules.edition, w.office.registry().version);
  assert.deepEqual(rules.zones[0], { id: "site-a", name: "Site A", lat: SITE.lat, lon: SITE.lon, radiusMetres: 100, needsCode: false });
  assert.deepEqual([rules.questionsPerDay, rules.phonesRememberHours], [10, 24]);
});

test("asked and answered: proved only after the proofs were checked here", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const asked = await w.guard.ask({ phone: phone.deviceId, ...ABOUT });
  const waiting = w.guard.wait(asked.id);
  await w.answer(phone);
  const answer = await waiting;
  assert.deepEqual(answer, {
    id: asked.id,
    phone: phone.deviceId,
    state: "proved",
    reason: null,
    refusal: null,
    zone: { id: "site-a", name: "Site A" },
    side: "inside",
    parts: 1,
    purpose: PURPOSE,
    from: ABOUT.from,
    to: ABOUT.to,
    seen: [{ from: ABOUT.from, to: ABOUT.to }],
    askedAt: date(T0 + 400),
    answeredAt: date(T0 + 400),
    until: date(T0 + 1000),
    rating: { level: "high", score: 100, findings: [] },
  } satisfies Answer);
  assert.deepEqual(await w.guard.answer(asked.id), answer);
});

test("each other end is told apart, with a reason", async () => {
  const w = await running();
  const [there, coarse, declines, refuses] = [await w.phoneAt(30), await w.phoneAt(30, { accuracy: 80 }), await w.phoneAt(30), await w.phoneAt(30)];
  w.at(T0 + 400);
  const ask = (phone: ProverDevice, more = {}) => w.guard.ask({ phone: phone.deviceId, ...ABOUT, ...more });
  const [wider, denied, declined, refused] = [await ask(there), await ask(coarse), await ask(declines), await ask(refuses)];
  await w.answer(there, "prove", COLABA);
  await w.answer(coarse);
  await w.answer(declines, "decline");
  await w.answer(refuses, "refuse");
  const got = await Promise.all([wider, denied, declined, refused].map(({ id }) => w.guard.wait(id)));
  assert.deepEqual(got.map((a) => a.state), ["wider", "denied", "no-proof", "refused"]);
  assert.deepEqual(got[0].zone, { id: "colaba", name: "Colaba" }, "it proved only that it was in there");
  assert.match(got[1].reason!, /Medium.*fresh fix/);
  assert.equal(got[2].reason, null, "nobody can tell why");
  assert.equal(got[3].refusal, "no-zone");
  assert.match(got[3].reason!, /no registered zone/i);
  // One that nobody answers has no proof either, once its time is up.
  const silent = await ask(declines);
  w.at(silent.until.getTime() / 1000 + 1);
  assert.equal((await w.guard.wait(silent.id)).state, "no-proof");
});

test("an answer that was changed on its way doesn't count, whoever changed it", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  const away = await w.phoneAt(3000);
  w.at(T0 + 400);
  const asked = await w.guard.ask({ phone: phone.deviceId, ...ABOUT });
  const other = await w.guard.ask({ phone: away.deviceId, ...ABOUT });
  await w.answer(phone);
  await w.answer(away, "decline");
  const real = await (await fetch(`${w.url}/api/queries/${asked.id}`, { headers: { authorization: `Bearer ${w.token}` } })).json() as ResultJson;
  const through = (change: (r: ResultJson) => ResultJson) =>
    w.client({
      fetch: (async (url: string, init) => {
        const response = await fetch(url, init);
        return /\/api\/queries\/[^/]+$/.test(url) ? Response.json(change(await response.json() as ResultJson)) : response;
      }) as Fetch,
    });
  const state = async (id: string, change: (r: ResultJson) => ResultJson) => {
    const answer = await through(change).answer(id);
    if (answer.state === "invalid") assert.ok(answer.reason);
    return answer.state;
  };
  assert.equal(await state(asked.id, (r) => r), "proved");
  assert.equal(await state(asked.id, (r) => ({ ...r, proofs: r.proofs!.map((p) => ({ ...p, proof: { ...p.proof, pi_a: ["1", "2", "1"] } })) })), "invalid");
  assert.equal(await state(asked.id, (r) => ({ ...r, assurance: { ...r.assurance!, score: 99 } })), "invalid");
  assert.equal(await state(asked.id, (r) => ({ ...r, tStart: r.tStart - 3600 })), "invalid");
  assert.equal(await state(other.id, () => real), "invalid", "the answer to another question");
  assert.equal(await state(other.id, (r) => ({ ...r, state: "proved" })), "invalid");
  assert.equal(await state(asked.id, (r) => ({ ...r, state: "gone" as never })), "invalid");
});

test("with the admin's fingerprint, rules signed by anybody else don't count", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const admin = await fingerprint(w.office.authorizer.publicKey);
  const sure = w.client({ admin: admin.toLowerCase().replaceAll(" ", "") });
  const asked = await sure.ask({ phone: phone.deviceId, ...ABOUT });
  await w.answer(phone);
  assert.equal((await sure.wait(asked.id)).state, "proved");

  const fooled = w.client({ admin: "0000 1111 2222 3333 4444" });
  assert.equal(await reasonOf(fooled.rules()), "other-admin");
  assert.equal(await reasonOf(fooled.ask({ phone: phone.deviceId, ...ABOUT })), "other-admin");
  const answer = await fooled.answer(asked.id);
  assert.equal(answer.state, "invalid");
  assert.match(answer.reason!, /admin/);
  assert.throws(() => w.client({ admin: "Asha" }), /fingerprint/);
});

test("many answers are waited for with few requests, also while the server is away for a moment", async () => {
  const w = await running({ policy: { budget: 200 } });
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  let down = false;
  const paths: string[] = [];
  const guard = w.client({
    every: 0.02,
    fetch: (async (url: string, init) => {
      paths.push(new URL(url).pathname);
      if (down) throw new TypeError("fetch failed");
      return fetch(url, init);
    }) as Fetch,
  });
  const asked = await Promise.all(Array.from({ length: 20 }, (_, i) => guard.ask({ phone: phone.deviceId, ...ABOUT, from: date(T0 + 60 + i) })));
  paths.length = 0;
  const all = Promise.all(asked.map((a) => guard.wait(a.id)));
  await new Promise((r) => setTimeout(r, 100));
  down = true;
  await new Promise((r) => setTimeout(r, 100));
  down = false;
  await w.answer(phone, "decline");
  assert.deepEqual(new Set((await all).map((a) => a.state)), new Set(["no-proof"]));
  assert.equal(paths.filter((path) => path.startsWith("/api/queries/")).length, 20, "each is looked at once by itself, and after that one look is for all");
  // It gives up a while after the question has ended.
  const last = await guard.ask({ phone: phone.deviceId, ...ABOUT, within: 1 });
  const lost = reasonOf(guard.wait(last.id));
  await new Promise((r) => setTimeout(r, 60));
  down = true;
  assert.equal(await lost, "unreachable");
});

test("a question goes out once, also if the answer to it was lost on the way", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  let lose = 1;
  const guard = w.client({
    tries: 3,
    fetch: (async (url: string, init) => {
      const response = await fetch(url, init);
      if (init?.method === "POST" && lose-- > 0) throw new TypeError("fetch failed");
      return response;
    }) as Fetch,
  });
  const asked = await guard.ask({ phone: phone.deviceId, ...ABOUT });
  assert.equal(asked.state, "waiting");
  assert.equal((await w.server.pending(phone.deviceId)).length, 1);
});

test("earlier answers come page after page, those about a time and no others", async () => {
  const w = await running({ policy: { budget: 200 } });
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const guard = w.client({ fetch: ((url: string, init) => fetch(url.replace("limit=500", "limit=2"), init)) as Fetch });
  const asked: string[] = [];
  for (let i = 0; i < 5; i++) asked.push((await guard.ask({ phone: phone.deviceId, ...ABOUT, from: date(T0 + 60 + i) })).id);
  const before = await guard.ask({ phone: phone.deviceId, zone: "site-a", from: date(T0 - DAY), to: date(T0 - DAY + 60) });
  await w.answer(phone, "decline");
  const seen: string[] = [];
  for await (const answer of guard.answers({ from: date(T0), to: date(T0 + 300) })) seen.push(answer.id);
  assert.deepEqual(seen, asked.toReversed(), "the newest first");
  const every: string[] = [];
  for await (const { id } of guard.answers()) every.push(id);
  assert.deepEqual(every, [before.id, ...asked.toReversed()]);
});

test("the phones that let it ask, and whose they are by the invitations a program made", async () => {
  const w = await running();
  const [asha, bilal, nobody] = [await w.guard.invitation(), await w.guard.invitation(), await w.guard.invitation()];
  assert.equal(asha.link, `${w.url}/phone#invite=${PROGRAM}.${asha.code}`);
  assert.deepEqual(inviteFrom(asha.link), { verifierId: PROGRAM, code: asha.code });
  const invited = async (code: string) => {
    const phone = await ProverDevice.create(prove);
    await w.server.registerDevice(phone.publicKey);
    assert.deepEqual(await w.server.setConsent(await phone.consent(PROGRAM, "grant", w.now(), await takeUp(code, phone.deviceId))), { ok: true });
    return phone.deviceId;
  };
  const [first, second] = [await invited(asha.code), await invited(bilal.code)];
  w.at(T0 + 5);
  await invited(asha.code); // she passed the link on: whoever was first keeps it
  assert.deepEqual(await w.guard.phonesOf([asha.code, bilal.code, nobody.code]), new Map([[asha.code, first], [bilal.code, second]]));
  const phones = await w.guard.phones();
  assert.equal(phones.length, 3);
  assert.deepEqual([phones[0].since, phones[0].used, phones[0].left, phones[0].nextAt], [date(T0), 0, 10, null]);
});

test("a receipt can be checked by anybody, without the server", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const { id } = await w.guard.ask({ phone: phone.deviceId, ...ABOUT });
  await w.answer(phone);
  await w.guard.wait(id);
  w.at(T0 + 500);
  await w.guard.ask({ phone: phone.deviceId, ...ABOUT }); // so that the log goes on
  const text = JSON.stringify(await w.guard.receipt(id));
  const admin = await fingerprint(w.office.authorizer.publicKey);
  const checked = await checkReceipt(text);
  assert.ok(checked.holds);
  assert.deepEqual([checked.admin, checked.askedBy, checked.answer.state, checked.answer.id], [admin, { id: PROGRAM, name: "HR system", organisation: "Site A" }, "proved", id]);
  assert.ok(checked.onRecord instanceof Date, "the log shows that the phone's batch was there before the question");
  assert.equal((await checkReceipt(text, { admin })).holds, true);
  assert.equal((await checkReceipt(text, { admin: "0000 1111 2222 3333 4444" })).holds, false);
  assert.equal((await checkReceipt(text.replace('"purpose":"Attendance"', '"purpose":"Attendence"'))).holds, false);
  await assert.rejects(checkReceipt("{}"), /isn't a QueryGuard receipt/);
});

test("a headcount: how many were there, and nobody's name or phone", async () => {
  const w = await running();
  w.at(T0 + 400);
  assert.equal(await reasonOf(w.guard.askHeadcount(ABOUT)), "bad-window", "three minutes are too short");
  const about = { zone: "site-a", from: date(T0), to: date(T0 + 299) };
  assert.equal(await reasonOf(w.guard.askHeadcount(about)), "too-few-phones");
  const phones = await Promise.all([30, 30, 30, 30, 30, 30, 3000].map((north) => w.phoneAt(north)));
  for (const phone of phones) assert.deepEqual(await w.server.setMember(await phone.beCounted(true, w.now())), { ok: true });

  const asked = await w.guard.askHeadcount({ ...about, within: 60 });
  assert.deepEqual([asked.state, asked.count, asked.phones, asked.zone], ["open", null, 7, { id: "site-a", name: "Site A" }]);
  const entries = (await w.server.headcountEntries(asked.id))!.map(BigInt);
  const inbox = await w.server.readInbox({ deviceId: phones[0].deviceId, time: w.now(), signature: await phones[0].inboxSignature(w.now()) });
  assert.ok(inbox.ok);
  const h = inbox.headcounts.find((o) => o.headcountId === asked.id)!;
  for (const phone of phones.slice(0, 6)) assert.deepEqual(await w.server.count(asked.id, (await phone.mark(h, entries))!), { ok: true });
  w.at(asked.until.getTime() / 1000 + 1);
  assert.deepEqual(await w.client().waitHeadcount(asked.id), { ...asked, state: "closed", count: 5 } satisfies Headcount, "never all that were there, if that is nearly everybody");

  // A number that doesn't have its proofs is no number.
  const doctored = w.client({
    fetch: (async (url: string, init) => {
      const response = await fetch(url, init);
      return url.includes("/api/headcounts/") ? Response.json({ ...((await response.json()) as object), count: 6 }) : response;
    }) as Fetch,
  });
  const { state, count, reason } = await doctored.headcount(asked.id);
  assert.deepEqual([state, count], ["invalid", null]);
  assert.ok(reason);

  // Nor is one under rules that the admin didn't sign.
  const otherRules = w.client({
    fetch: (async (url: string, init) => {
      const response = await fetch(url, init);
      if (!/\/api\/registry\/\d+$/.test(url)) return response;
      const edition = (await response.json()) as { registry: { issuedAt: number } };
      return Response.json({ ...edition, registry: { ...edition.registry, issuedAt: edition.registry.issuedAt - 1 } });
    }) as Fetch,
  });
  const unsigned = await otherRules.headcount(asked.id);
  assert.deepEqual([unsigned.state, unsigned.count], ["invalid", null]);
  assert.match(unsigned.reason!, /signed/);
  const another = await w.client({ admin: "0000 1111 2222 3333 4444" }).headcount(asked.id);
  assert.deepEqual([another.state, another.count], ["invalid", null]);
  assert.match(another.reason!, /another admin/);
});

test("a question is signed anew if a clock was put right in between", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  await w.guard.ask({ phone: phone.deviceId, ...ABOUT });
  w.at(T0 + 4000);
  assert.deepEqual((await w.guard.ask({ phone: phone.deviceId, ...ABOUT })).askedAt, date(T0 + 4000));
});

test("what goes wrong says what it is", async () => {
  const w = await running({ purposes: ["Attendance", "Safety drill"] });
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const ask = (more: object = {}, guard = w.guard) => reasonOf(guard.ask({ phone: phone.deviceId, ...ABOUT, purpose: PURPOSE, ...more }));
  assert.equal(await ask({ zone: "site-b" }), "unknown-zone");
  assert.equal(await ask({ purpose: undefined }), "wrong-purpose", "with two, it has to say which");
  assert.equal(await ask({ purpose: "Curiosity" }), "wrong-purpose");
  assert.equal(await ask({ from: ABOUT.to, to: ABOUT.from }), "bad-window");
  assert.equal(await ask({ from: "last week" }), "bad-window");
  assert.equal(await ask({ phone: "A".repeat(22) }), "not-allowed");
  assert.equal(await ask({ phone: "Asha" }), "unknown-device");
  assert.equal(await ask({}, w.client({ key: undefined })), "no-key");
  assert.equal(await ask({}, w.client({ token: "qgv_wrong" })), "bad-token");
  assert.equal(await ask({}, w.client({ token: undefined })), "bad-token");
  assert.equal(await ask({}, w.client({ server: "http://127.0.0.1:1" })), "unreachable");
  assert.equal(await ask({}, w.client({ fetch: (async () => new Response("<h1>Welcome to nginx</h1>", { status: 200, headers: { "content-type": "text/html" } })) as Fetch })), "not-queryguard");
  assert.equal(await reasonOf(w.guard.answer("nothing")), "not-found");
  assert.throws(() => w.client({ server: "location.example.com" }), /https:\/\//);
  assert.throws(() => w.client({ key: "secret" }), /isn't a QueryGuard key/);
  // A circle of its own goes too: QueryGuard answers it for a zone in the rules.
  const circle = await w.guard.ask({ phone: phone.deviceId, ...ABOUT, purpose: PURPOSE, zone: { lat: SITE.lat, lon: SITE.lon, radiusMetres: 40 } });
  assert.equal(circle.state, "waiting");
});

test("a webhook is set, tried out, sent an answer, and removed", async () => {
  const w = await running();
  const { guard } = w;
  const got: { headers: IncomingHttpHeaders; body: string }[] = [];
  let status = 200;
  const system = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    got.push({ headers: request.headers, body });
    response.writeHead(status).end();
  }).listen(0, "127.0.0.1");
  after(() => system.close().closeAllConnections());
  await once(system, "listening");
  const address = `http://127.0.0.1:${(system.address() as AddressInfo).port}/answers`;

  assert.equal(await guard.webhook(), null);
  await assert.rejects(guard.testWebhook(), { name: "QueryGuardError" }, "there's nothing to try out");
  await assert.rejects(guard.setWebhook("http://example.com/answers"), { reason: "not-https" });
  const { webhook, secret } = await guard.setWebhook(address);
  assert.deepEqual([webhook.url, webhook.lastAt, webhook.waiting], [address, null, 0]);

  assert.equal(await guard.testWebhook(), "200");
  const read = async ({ headers, body }: (typeof got)[0]) => readHook({ secret, headers, body });
  // The server's clock stands still in this test, at another time than the reader's.
  assert.deepEqual(await read(got[0]), { ok: false, reason: "time" });

  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const asked = await guard.ask({ phone: phone.deviceId, zone: "site-a", from: date(T0 + 60), to: date(T0 + 240) });
  await w.answer(phone);
  await w.hooks.tick();
  assert.deepEqual(JSON.parse(got[1].body), { type: "question.ended", timestamp: date(T0 + 400).toISOString().replace(".000Z", "Z"), data: { queryId: asked.id, state: "proved" } });
  const { lastResult, lastAt, failingSince } = (await guard.webhook())!;
  assert.deepEqual([lastResult, lastAt, failingSince], ["200", date(T0 + 400), null]);

  status = 503;
  assert.equal(await guard.testWebhook(), "503");
  assert.deepEqual((await guard.webhook())!.failingSince, date(T0 + 400));

  await guard.removeWebhook();
  assert.equal(await guard.webhook(), null);
});
