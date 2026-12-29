// QueryGuard, on the phone in front of the prover: it answers only questions signed by an
// approved verifier its owner allows, about registered zones, within the budget, and
// never so that the answers together place the phone too closely.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { bareShape, offsetMetres, shapeWith, type Shape } from "../packages/core/src/geo.ts";
import { crossings, QueryGuard, type Ruling } from "../packages/core/src/guard.ts";
import { DEFAULT_POLICY, signRegistry, type Policy, type RegisteredZone, type Registry } from "../packages/core/src/registry.ts";
import { signQuestion, type Query, type Question } from "../packages/core/src/protocol.ts";

const T0 = 1_766_300_000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const PHONE = "seDl91Z8b8o26-Dh1LME7w";

const zone = (zoneId: string, lat: number, lon: number, radiusMetres: number): RegisteredZone => ({ zoneId, name: zoneId, lat, lon, radiusMetres });
const site = zone("site-a", 18.922, 72.835, 150);
const beside = zone("beside", 18.922, 72.837, 150); // 211 m east of the site: a small overlap
const ward = zone("colaba", 18.92, 72.835, 900); // around both
const far = zone("bandra", 19.055, 72.83, 400);

type Verifier = { verifierId: string; organisation: string; keys: DeviceKeys };

// A phone whose guard has the authorizer's registry, with two verifiers of one
// organisation and one of another, all allowed by the owner.
async function world(options: { zones?: RegisteredZone[]; policy?: Partial<Policy> } = {}) {
  const authorizer = await createDeviceKeys();
  const verifier = async (verifierId: string, organisation: string): Promise<Verifier> => ({ verifierId, organisation, keys: await createDeviceKeys() });
  const [desk, gate, rival] = [await verifier("site-a-desk", "Site A"), await verifier("site-a-gate", "Site A"), await verifier("rival-desk", "Rival")];
  let registry: Registry = {
    version: 1,
    issuedAt: T0,
    policy: { ...DEFAULT_POLICY, ...options.policy },
    zones: options.zones ?? [site, beside, ward, far],
    verifiers: [desk, gate, rival].map((v) => ({
      verifierId: v.verifierId,
      name: v.verifierId,
      organisation: v.organisation,
      purposes: ["Attendance", "Visitor log"],
      publicKey: v.keys.publicKey,
      expiresAt: T0 + 30 * DAY,
    })),
  };
  const guard = new QueryGuard(PHONE);
  const publish = async (change: Partial<Registry>) => {
    registry = { ...registry, version: registry.version + 1, ...change };
    return guard.learn(authorizer.publicKey, await signRegistry(authorizer, registry));
  };
  assert.equal(await guard.learn(authorizer.publicKey, await signRegistry(authorizer, registry)), "adopted");
  for (const v of [desk, gate, rival]) guard.consent(v.verifierId, true, T0);
  return { authorizer, guard, desk, gate, rival, publish, registry: () => registry };
}

let nonce = 1n;
function ask(v: Verifier, area: Shape, at: number, change: Partial<Question> = {}): Promise<Query> {
  return signQuestion(v.keys, {
    verifierId: v.verifierId,
    deviceId: PHONE,
    zone: bareShape(area),
    side: "inside",
    parts: 1,
    purpose: "Attendance",
    tStart: at - 900,
    tEnd: at,
    nonce: (nonce += 1n),
    issuedAt: at,
    expiresAt: at + 600,
    ...change,
  });
}

// The guard rules on a question and the phone answers it, as the phone app does.
async function answer(guard: QueryGuard, query: Query, said: "yes" | "no", now = query.issuedAt): Promise<Ruling> {
  const ruling = await guard.rule(query, now);
  if (ruling.action === "ignore") return ruling;
  guard.record(query, ruling, now, ruling.action === "deny" ? undefined : ruling.action === "withhold" ? "no" : said);
  guard.done(query.queryId);
  return ruling;
}

const brief = (r: Ruling) =>
  r.action === "deny" || r.action === "ignore" ? `${r.action}: ${r.reason}` : r.action === "coarsen" ? `coarsen to ${r.zone.zoneId}: ${r.because}` : `${r.action} ${r.zone.zoneId}`;

// ---------------- who may ask ----------------

test("a question about a registered zone, signed by an approved verifier the owner allows, is allowed", async () => {
  const { guard, desk } = await world();
  const ruling = await guard.rule(await ask(desk, site, T0), T0 + 2);
  assert.deepEqual(ruling, { action: "allow", zone: site, organisation: "Site A" });
});

test("before it has any rules, the guard answers nobody", async () => {
  const { desk } = await world();
  const guard = new QueryGuard(PHONE);
  guard.consent(desk.verifierId, true, T0);
  assert.equal(brief(await guard.rule(await ask(desk, site, T0), T0)), "ignore: no-rules");
});

test("a question from someone the authorizer hasn't approved, or no longer approves, is ignored", async () => {
  const { guard, desk, rival, publish, registry } = await world();
  const stranger = { ...desk, verifierId: "stranger", keys: await createDeviceKeys() };
  guard.consent("stranger", true, T0);
  assert.equal(brief(await guard.rule(await ask(stranger, site, T0), T0)), "ignore: not-approved");
  assert.equal(brief(await guard.rule(await ask(desk, site, T0 + 30 * DAY), T0 + 30 * DAY)), "ignore: not-approved", "its credential ran out");
  assert.equal(await publish({ verifiers: registry().verifiers.filter((v) => v.verifierId !== rival.verifierId) }), "adopted");
  assert.equal(brief(await guard.rule(await ask(rival, site, T0), T0)), "ignore: not-approved", "taken out of the registry");
});

test("a question not signed with the verifier's registered key, or changed since, is ignored", async () => {
  const { guard, desk, gate } = await world();
  const other = await ask({ ...desk, keys: gate.keys }, site, T0);
  assert.equal(brief(await guard.rule(other, T0)), "ignore: bad-signature");
  const signed = await ask(desk, site, T0);
  assert.equal(brief(await guard.rule({ ...signed, zone: { ...signed.zone, radiusMetres: 151 } }, T0)), "ignore: bad-signature");
  assert.equal(brief(await guard.rule({ ...signed, queryId: (await ask(desk, site, T0)).queryId }, T0)), "ignore: bad-signature");
  assert.equal(brief(await guard.rule({ ...signed, purpose: "Payroll" }, T0)), "ignore: bad-signature", "the owner isn't told that the desk asked for this");
});

test("a question for another phone is ignored, though its signature is good", async () => {
  const { guard, desk } = await world();
  assert.equal(brief(await guard.rule(await ask(desk, site, T0, { deviceId: "AAAAAAAAAAAAAAAAAAAAAA" }), T0)), "ignore: bad-signature");
});

test("only the owner's own choice lets a verifier ask, whatever the server says", async () => {
  const { guard, desk, gate } = await world();
  guard.consent(desk.verifierId, false, T0 + 5);
  assert.equal(brief(await guard.rule(await ask(desk, site, T0 + 10), T0 + 10)), "ignore: not-allowed");
  assert.equal(brief(await guard.rule(await ask(gate, site, T0 + 10), T0 + 10)), "allow site-a", "a choice is per verifier");
  assert.deepEqual(guard.consents, { "site-a-desk": { granted: false, time: T0 + 5 }, "site-a-gate": { granted: true, time: T0 }, "rival-desk": { granted: true, time: T0 } });
});

test("an old question, one from the future, or one that never runs out is ignored", async () => {
  const { guard, desk } = await world();
  const query = await ask(desk, site, T0);
  assert.equal(brief(await guard.rule(query, T0 + 600)), "allow site-a", "until its last second");
  assert.equal(brief(await guard.rule(query, T0 + 601)), "ignore: stale");
  assert.equal(brief(await guard.rule(query, T0 - 300)), "allow site-a", "the phone's clock may be five minutes behind");
  assert.equal(brief(await guard.rule(query, T0 - 301)), "ignore: stale");
  assert.equal(brief(await guard.rule(await ask(desk, site, T0, { expiresAt: T0 + 601 }), T0)), "ignore: stale", "good for longer than ten minutes");
});

test("a question is answered once: shown again after its answer was taken, it's ignored", async () => {
  const { guard, desk } = await world();
  const query = await ask(desk, site, T0);
  const ruling = await guard.rule(query, T0);
  assert.equal(ruling.action, "allow");
  if (ruling.action !== "allow") return;
  guard.record(query, ruling, T0, "no");
  // The answer may not have got through: until it has, the phone may send it again, and
  // it still counts as one question.
  assert.deepEqual(await guard.rule(query, T0 + 5), ruling);
  guard.record(query, ruling, T0 + 5, "no");
  assert.equal(guard.usage("Site A", T0 + 5).used, 1);
  const second = await ask(desk, far, T0);
  await guard.rule(second, T0 + 5).then((r) => r.action === "allow" && guard.record(second, r, T0 + 5, "no"));
  guard.done(query.queryId);
  assert.equal(brief(await guard.rule(query, T0 + 6)), "ignore: repeated");
  assert.equal(brief(await guard.rule(second, T0 + 6)), "allow bandra", "the other one's answer may still have to go out again");
});

test("a question for a purpose this verifier isn't approved for is ignored", async () => {
  const { guard, desk } = await world();
  assert.equal(brief(await guard.rule(await ask(desk, site, T0, { purpose: "Visitor log" }), T0)), "allow site-a");
  for (const purpose of ["Payroll", "attendance", ""]) {
    assert.equal(brief(await guard.rule(await ask(desk, site, T0, { purpose }), T0)), "ignore: wrong-purpose", purpose);
  }
});

// ---------------- zones ----------------

test("a zone with corners is allowed like any other, and widens a question inside it", async () => {
  const campus: RegisteredZone = {
    zoneId: "campus",
    name: "Campus",
    ...shapeWith([[18.92, 72.834], [18.92, 72.838], [18.923, 72.838], [18.923, 72.834]].map(([lat, lon]) => ({ lat, lon }))),
  };
  const { guard, desk } = await world({ zones: [campus, ward] });
  const at = (area: Shape) => ask(desk, area, T0).then((q) => guard.rule(q, T0)).then(brief);
  assert.equal(await at(campus), "allow campus");
  assert.equal(await at({ lat: 18.9227, lon: 72.8343, radiusMetres: 20 }), "coarsen to campus: unregistered");
  assert.equal(await at({ ...bareShape(campus), corners: undefined }), "coarsen to colaba: unregistered", "the circle around it is another area");
  await answer(guard, await ask(desk, campus, T0), "yes");
  assert.deepEqual(guard.state.told[0].zone, bareShape(campus));
});

test("a circle that isn't registered is answered for the smallest registered zone around it", async () => {
  const { guard, desk } = await world();
  const at = (circle: Shape) => ask(desk, circle, T0).then((q) => guard.rule(q, T0)).then(brief);
  assert.equal(await at({ lat: 18.9221, lon: 72.8351, radiusMetres: 20 }), "coarsen to site-a: unregistered");
  assert.equal(await at({ ...site, radiusMetres: 149 }), "coarsen to site-a: unregistered", "a metre smaller than the site");
  assert.equal(await at({ ...site, radiusMetres: 160 }), "coarsen to colaba: unregistered");
  assert.equal(await at({ lat: 18.95, lon: 72.835, radiusMetres: 50 }), "deny: no-zone");
});

// ---------------- the budget ----------------

test("an organisation gets a fixed number of questions in 24 hours, shared by all its verifiers", async () => {
  const { guard, desk, gate, rival } = await world({ policy: { budget: 3 } });
  for (const [i, v] of [desk, gate, desk].entries()) assert.equal(brief(await answer(guard, await ask(v, site, T0 + i * HOUR), "no")), "allow site-a");
  const at = T0 + 3 * HOUR;
  assert.equal(brief(await answer(guard, await ask(gate, site, at), "no")), "deny: over-budget");
  assert.equal(brief(await answer(guard, await ask(rival, site, at), "no")), "allow site-a", "another organisation has its own");
  assert.deepEqual(guard.usage("Site A", at), { used: 3, budget: 3, nextAt: T0 + DAY });
  assert.deepEqual(guard.usage("Rival", at), { used: 1, budget: 3, nextAt: null });
  assert.deepEqual(guard.usage("Nobody", at), { used: 0, budget: 3, nextAt: null });

  // The first question drops out of the count exactly 24 hours after it was answered.
  assert.equal(brief(await guard.rule(await ask(desk, site, T0 + DAY - 1), T0 + DAY - 1)), "deny: over-budget");
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + DAY), "no")), "allow site-a");
  assert.deepEqual(guard.usage("Site A", T0 + DAY), { used: 3, budget: 3, nextAt: T0 + HOUR + DAY });
});

test("a question refused for the budget doesn't use the budget, but one refused for its zone does", async () => {
  const { guard, desk } = await world({ policy: { budget: 2 } });
  assert.equal(brief(await answer(guard, await ask(desk, { lat: 18.95, lon: 72.835, radiusMetres: 50 }, T0), "no")), "deny: no-zone");
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + 1), "no")), "allow site-a");
  for (let i = 0; i < 5; i += 1) assert.equal(brief(await answer(guard, await ask(desk, site, T0 + 10 + i), "no")), "deny: over-budget");
  assert.equal(brief(await answer(guard, await ask(desk, { lat: 18.95, lon: 72.835, radiusMetres: 50 }, T0 + 18), "no")), "deny: over-budget", "whatever it asks about");
  assert.equal(guard.usage("Site A", T0 + 20).used, 2);
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + DAY + 1), "no")), "allow site-a", "asking while over budget didn't push it back");
});

// ---------------- overlap ----------------

test("a zone that would cut an earlier answer too fine is answered for a wider zone around both", async () => {
  const { guard, desk, gate, rival } = await world();
  assert.equal(brief(await answer(guard, await ask(desk, site, T0), "yes")), "allow site-a");
  assert.equal(brief(await answer(guard, await ask(gate, beside, T0 + 60), "yes")), "coarsen to colaba: too-narrow", "another verifier of the same organisation");
  assert.equal(brief(await answer(guard, await ask(rival, beside, T0 + 60), "yes")), "allow beside", "another organisation knows nothing yet");
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + 90), "yes")), "allow site-a", "the same zone again gives nothing away");
  assert.equal(brief(await answer(guard, await ask(desk, far, T0 + 90), "no")), "allow bandra", "a zone elsewhere is fine");
});

test("two organisations told about the same zone are each held to their own answer", async () => {
  const { guard, desk, rival } = await world();
  for (const [i, v] of [desk, rival].entries()) await answer(guard, await ask(v, site, T0 + i), "yes");
  for (const v of [desk, rival]) {
    assert.equal(brief(await guard.rule(await ask(v, beside, T0 + 60), T0 + 60)), "coarsen to colaba: too-narrow", v.organisation);
  }
});

test("with no wider zone to fall back on, it is refused", async () => {
  const { guard, desk } = await world({ zones: [site, beside] });
  await answer(guard, await ask(desk, site, T0), "yes");
  assert.equal(brief(await answer(guard, await ask(desk, beside, T0 + 60), "yes")), "deny: too-narrow");
  assert.equal(guard.usage("Site A", T0 + 60).used, 2, "and it counts as a question");
});

test("a no counts too: after one, a zone that is mostly the same would give away the sliver left over", async () => {
  const shifted = zone("shifted", 18.922, 72.836, 150); // 105 m east of the site
  const { guard, desk } = await world({ zones: [site, shifted, beside] });
  await answer(guard, await ask(desk, site, T0), "no");
  assert.equal(brief(await answer(guard, await ask(desk, shifted, T0 + 60), "yes")), "deny: too-narrow");
  assert.equal(brief(await answer(guard, await ask(desk, beside, T0 + 90), "no")), "allow beside", "most of this one is still open");
});

test("answers count together for good, not just for a day: the same home on another night", async () => {
  const { guard, desk } = await world({ zones: [site, beside, far] });
  await answer(guard, await ask(desk, site, T0), "yes");
  await answer(guard, await ask(desk, far, T0 + 10 * HOUR), "yes"); // somewhere else in between
  const nextWeek = T0 + 7 * DAY;
  assert.equal(brief(await answer(guard, await ask(desk, beside, nextWeek), "yes")), "deny: too-narrow");
  assert.deepEqual(guard.usage("Site A", nextWeek), { used: 1, budget: 10, nextAt: null }, "the budget has long been free again");
});

test("the answer counted is the one given: for the wider zone, when that's what was answered", async () => {
  const { guard, desk } = await world();
  await answer(guard, await ask(desk, { ...ward, radiusMetres: 890 }, T0), "yes"); // answered for Colaba
  const area = (r: number) => Math.PI * r * r;
  assert.ok(Math.abs(guard.placing("Site A") - area(900)) < area(900) * 0.01);
  assert.equal(guard.placing("Rival"), Number.POSITIVE_INFINITY);
  await answer(guard, await ask(desk, site, T0 + 60), "yes");
  assert.ok(Math.abs(guard.placing("Site A") - area(150)) < area(150) * 0.01);
});

test("a proof of being outside counts as a no about the zone, and the lack of one as a yes", async () => {
  const { guard, desk } = await world();
  await answer(guard, await ask(desk, site, T0, { side: "outside" }), "yes");
  await answer(guard, await ask(desk, far, T0 + 1, { side: "outside" }), "no");
  assert.deepEqual(guard.state.told.map(({ zone, yes, no }) => [zone.radiusMetres, yes, no]), [[150, false, true], [400, true, false]]);
  await answer(guard, await ask(desk, site, T0 + 2), "yes");
  assert.deepEqual(guard.state.told.map(({ zone, yes, no }) => [zone.radiusMetres, yes, no]), [[400, true, false], [150, true, true]], "both, about the same zone");
});

// ---------------- all organisations together ----------------

test("an answer that would place the phone too closely with what others were told is withheld", async () => {
  const { guard, desk, rival } = await world({ policy: { pooledMetres: 100 } });
  await answer(guard, await ask(desk, site, T0), "yes");
  const query = await ask(rival, beside, T0 + 60);
  const ruling = await guard.rule(query, T0 + 60);
  assert.deepEqual(ruling, { action: "withhold", organisation: "Rival", zone: beside }, "never widened: that would tell Rival somebody else had asked");
  assert.ok(ruling.action === "withhold");
  guard.record(query, ruling, T0 + 60, "no");
  assert.deepEqual(await guard.rule(query, T0 + 61), ruling, "until its answer has got through");
  guard.done(query.queryId);
  assert.deepEqual(guard.state.told.at(-1), { organisation: "Rival", zone: bareShape(beside), yes: false, no: true, withheld: true }, "Rival reads it as a no");
  assert.equal(guard.usage("Rival", T0 + 60).used, 1, "and has used a question");
  assert.equal(brief(await guard.rule(await ask(rival, far, T0 + 90), T0 + 90)), "allow bandra");
  assert.equal(brief(await guard.rule(await ask(rival, ward, T0 + 90), T0 + 90)), "allow colaba");
});

test("an answer kept back isn't one: it can't use up what others may still be told", async () => {
  const shifted = zone("shifted", 18.922, 72.836, 150); // 105 m east of the site: all but the same
  const { guard, desk, rival } = await world({ zones: [site, shifted, ward], policy: { pooledMetres: 100 } });
  await answer(guard, await ask(desk, site, T0), "yes");
  const alone = guard.placingByAll();
  assert.equal(brief(await answer(guard, await ask(rival, shifted, T0 + 60), "yes")), "withhold shifted");
  assert.equal(guard.placingByAll(), alone, "whoever has every answer knows that this no means nothing");
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + DAY), "yes")), "allow site-a", "so Site A can go on asking about its own site");
  // Rival can't know, so for its own limit the no counts like any other.
  assert.equal(brief(await answer(guard, await ask(rival, site, T0 + DAY), "yes")), "coarsen to colaba: too-narrow");
});

test("an answer kept back is written down apart from what the same organisation really heard", async () => {
  const { guard, desk, rival, publish, registry } = await world({ policy: { pooledMetres: 0 } });
  await answer(guard, await ask(desk, site, T0), "yes");
  await answer(guard, await ask(rival, beside, T0 + 60), "yes");
  await publish({ policy: { ...registry().policy, pooledMetres: 100 } }); // a new edition: too close, from now on
  assert.equal(brief(await answer(guard, await ask(desk, site, T0 + 120), "yes")), "withhold site-a");
  const about = { organisation: "Site A", zone: bareShape(site) };
  assert.deepEqual(guard.state.told.filter((t) => t.organisation === "Site A"), [
    { ...about, yes: true, no: false },
    { ...about, yes: false, no: true, withheld: true },
  ]);
});

test("what everybody was told is judged by all of their answers, and each organisation by its own", async () => {
  const { guard, desk, rival } = await world({ policy: { pooledMetres: 0 } });
  await answer(guard, await ask(desk, ward, T0), "yes");
  await answer(guard, await ask(rival, site, T0 + 60), "yes");
  const [all, rivals] = [guard.placingByAll(), guard.placing("Rival")];
  assert.ok(Math.abs(all / rivals - 1) < 1e-4, `${all} and ${rivals}: the same but for which zone the map is centred on`);
  assert.ok(guard.placingByAll() < guard.placing("Site A") / 10);
});

test("a leftover that is the limit but for rounding will do", async () => {
  // What is left of the outer circle is 99.6% of a 100 m circle, or 98.8%.
  for (const [inner, outer, expected] of [[101, 142, "allow outer"], [100, 141, "deny: too-narrow"]] as const) {
    const zones = [zone("inner", 18.922, 72.835, inner), zone("outer", 18.922, 72.835, outer)];
    const { guard, desk } = await world({ zones });
    await answer(guard, await ask(desk, zones[0], T0), "no");
    assert.equal(brief(await guard.rule(await ask(desk, zones[1], T0 + 60), T0 + 60)), expected);
  }
});

test("the limit for all of them can be looser than the one for each, or off", async () => {
  // The two zones share 13,000 m²: more than a 50 m circle, less than a 70 m one.
  for (const [pooledMetres, expected] of [[0, "allow beside"], [50, "allow beside"], [70, "withhold beside"]] as const) {
    const { guard, desk, rival } = await world({ policy: { pooledMetres } });
    await answer(guard, await ask(desk, site, T0), "yes");
    assert.equal(brief(await guard.rule(await ask(rival, beside, T0 + 60), T0 + 60)), expected, `${pooledMetres} m`);
  }
});

test("an organisation's own limit is judged first, by its own answers alone", async () => {
  const { guard, desk, rival } = await world({ policy: { pooledMetres: 100 } });
  await answer(guard, await ask(rival, site, T0), "yes");
  await answer(guard, await ask(desk, site, T0 + 1), "yes");
  assert.equal(brief(await guard.rule(await ask(desk, beside, T0 + 60), T0 + 60)), "coarsen to colaba: too-narrow");
});

test("zones that would get in each other's way can be told before anybody asks about them", async () => {
  const named = (zones: RegisteredZone[], policy: Partial<Policy> = {}) =>
    crossings(zones, { ...DEFAULT_POLICY, ...policy }).map((c) => [c.a.zoneId, c.b.zoneId, c.forOthers]);
  assert.deepEqual(named([site, beside, ward, far]), [["site-a", "beside", false]], "they share 1.3 hectares: too little for one organisation, enough for two");
  const edge = zone("edge", 18.927, 72.835, 150); // 775 m north of the middle of the ward: 25 m of it sticks out
  assert.deepEqual(named([ward, edge]), [["colaba", "edge", true]]);
  assert.deepEqual(named([edge, ward]), [["edge", "colaba", true]], "whichever comes first");
  assert.deepEqual(named([ward, zone("most", 18.92, 72.835, 899)]), [["colaba", "most", true]], "a thin ring is as bad as a thin slice");
  assert.deepEqual(named([zone("most", 18.92, 72.835, 899), ward]), [["most", "colaba", true]]);
  assert.deepEqual(named([ward, edge], { pooledMetres: 0 }), [["colaba", "edge", false]]);
  assert.deepEqual(named([site, beside, ward, edge], { narrowestMetres: 10, pooledMetres: 0 }), [], "no limit to speak of");
  assert.deepEqual(named([ward, { ...ward, zoneId: "again" }]), [], "the same area twice is no trouble");

  // It is what the guard itself does, whichever of the two is asked about first.
  for (const [first, second, forOthers] of [[site, beside, false], [edge, ward, true]] as const) {
    const w = await world({ zones: [ward, edge, site, beside].filter((z) => z === first || z === second) });
    await answer(w.guard, await ask(w.desk, first, T0), "yes");
    assert.equal((await w.guard.rule(await ask(w.desk, second, T0 + 60), T0 + 60)).action, "deny");
    assert.equal((await w.guard.rule(await ask(w.rival, second, T0 + 60), T0 + 60)).action, forOthers ? "withhold" : "allow");
  }
});

test("a stricter registry applies to the next question, with the answers already given", async () => {
  const near = zone("near", 18.923, 72.835, 150); // 111 m north: shares about half
  const { guard, desk, publish, registry } = await world({ zones: [site, near] });
  await answer(guard, await ask(desk, site, T0), "yes");
  const query = await ask(desk, near, T0 + 60);
  assert.equal(brief(await guard.rule(query, T0 + 60)), "allow near", "the overlap is larger than a 100 m circle");
  assert.equal(await publish({ policy: { ...registry().policy, minRadiusMetres: 150, narrowestMetres: 150 } }), "adopted");
  assert.equal(brief(await guard.rule(query, T0 + 60)), "deny: too-narrow", "but not than a 150 m one");
});

// ---------------- the registry ----------------

test("the phone keeps to the first authorizer it met, until its owner accepts another", async () => {
  const { guard, authorizer, desk, registry } = await world();
  const other = await createDeviceKeys();
  const theirs = await signRegistry(other, { ...registry(), version: 9, policy: { ...registry().policy, budget: 200 } });
  assert.equal(await guard.learn(other.publicKey, theirs), "other-authorizer");
  assert.deepEqual([guard.authorizer, guard.registry?.version], [authorizer.publicKey, 1]);
  assert.equal(await guard.learn(authorizer.publicKey, theirs), "invalid", "the known name over another's signature");
  assert.equal(brief(await guard.rule(await ask(desk, site, T0), T0)), "allow site-a", "the old rules stay in force");
  guard.trust(other.publicKey);
  assert.equal(brief(await guard.rule(await ask(desk, site, T0), T0)), "ignore: no-rules", "until the new authorizer's arrive");
  assert.equal(await guard.learn(other.publicKey, theirs), "adopted");
  assert.equal(guard.registry?.policy.budget, 200);
});

test("accepting another authorizer ends every permission, but keeps the record of what was asked and told", async () => {
  const { guard, desk, registry } = await world({ policy: { budget: 3 } });
  await answer(guard, await ask(desk, site, T0), "yes");
  const other = await createDeviceKeys();
  guard.trust(guard.authorizer!);
  assert.equal(brief(await guard.rule(await ask(desk, site, T0 + 1), T0 + 1)), "allow site-a", "the same one again changes nothing");

  guard.trust(other.publicKey);
  assert.equal(await guard.learn(other.publicKey, await signRegistry(other, registry())), "adopted");
  const query = await ask(desk, beside, T0 + 2);
  assert.equal(brief(await guard.rule(query, T0 + 2)), "ignore: not-allowed", "the owner allowed whoever the old authorizer vouched for");
  guard.consent(desk.verifierId, true, T0 + 2);
  assert.equal(guard.usage("Site A", T0 + 2).used, 1);
  assert.equal(brief(await guard.rule(query, T0 + 2)), "coarsen to colaba: too-narrow", "the earlier answer still counts");
});

test("an old edition can't be brought back, and an unsound one isn't adopted", async () => {
  const { guard, authorizer, publish, registry } = await world();
  const first = await signRegistry(authorizer, registry());
  assert.equal(await guard.learn(authorizer.publicKey, first), "older", "the same version, but another document");
  assert.equal(await publish({ zones: [site] }), "adopted");
  assert.equal(await guard.learn(authorizer.publicKey, guard.registry!), "unchanged");
  assert.equal(await guard.learn(authorizer.publicKey, first), "older");
  assert.equal(await publish({ zones: [{ ...site, radiusMetres: 20 }] }), "invalid", "properly signed, but the zone is too small");
  assert.deepEqual(guard.registry?.zones, [site]);
  assert.equal(await new QueryGuard(PHONE).learn(authorizer.publicKey, { ...first, version: 5 }), "invalid");
});

// ---------------- saving ----------------

test("everything the guard knows survives a save and restore", async () => {
  const { guard, desk, rival } = await world({ policy: { budget: 2 } });
  const asked = await ask(desk, site, T0);
  await answer(guard, asked, "yes");
  await answer(guard, await ask(desk, far, T0 + 1), "no");
  guard.consent(rival.verifierId, false, T0 + 2);
  const reopened = new QueryGuard(PHONE, structuredClone(guard.state)); // what IndexedDB does to it
  assert.equal(brief(await reopened.rule(asked, T0 + 5)), "ignore: repeated");
  assert.equal(brief(await reopened.rule(await ask(desk, site, T0 + 5), T0 + 5)), "deny: over-budget");
  assert.equal(brief(await reopened.rule(await ask(desk, beside, T0 + DAY + 5), T0 + DAY + 5)), "coarsen to colaba: too-narrow");
  assert.equal(brief(await reopened.rule(await ask(rival, site, T0 + 5), T0 + 5)), "ignore: not-allowed");
  assert.equal(reopened.authorizer, guard.authorizer);
});

test("the guard's record holds zones and answers, never where the phone was", async () => {
  const { guard, desk } = await world();
  await answer(guard, await ask(desk, site, T0), "yes");
  const { told, handled } = guard.state;
  assert.deepEqual(told, [{ organisation: "Site A", zone: { lat: site.lat, lon: site.lon, radiusMetres: site.radiusMetres }, yes: true, no: false }]);
  assert.deepEqual(Object.keys(handled[0]).sort(), ["done", "organisation", "queryId", "ruling", "time"]);
});

// ---------------- an attack ----------------

// The same numbers on every run.
function numbers(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

test("a patient verifier can't walk in on a phone, however many zones the registry has", async () => {
  // Every grid crossing within 500 m is the centre of a 150 m zone, and the phone never
  // moves. One organisation asks about all of them, in any order, over as many days as it
  // takes, and once more at the end.
  const zones: RegisteredZone[] = [];
  for (let i = -4; i <= 4; i += 1) for (let j = -4; j <= 4; j += 1) zones.push(zone(`z-${i + 4}-${j + 4}`, (18_922 + i) / 1000, (72_835 + j) / 1000, 150));
  const limit = Math.PI * DEFAULT_POLICY.narrowestMetres ** 2;
  let [found, allowed, refused] = [0, 0, 0];
  for (let seed = 1; seed <= 6; seed += 1) {
    const { guard, desk } = await world({ zones });
    const next = numbers(seed * 7919);
    const home = { lat: 18.922 + (next() - 0.5) / 500, lon: 72.835 + (next() - 0.5) / 500 };
    const order = [...zones, ...zones].map((z) => ({ z, place: next() })).sort((a, b) => a.place - b.place);
    let at = T0;
    for (const { z } of order) {
      at += DAY / 10 + 1;
      const { x, y } = offsetMetres(z, home);
      const ruling = await answer(guard, await ask(desk, z, at, { expiresAt: at + 600 }), Math.hypot(x, y) <= z.radiusMetres ? "yes" : "no");
      if (ruling.action === "allow") allowed += 1;
      else refused += 1;
    }
    const placed = guard.placing("Site A");
    assert.ok(placed >= limit * 0.98, `seed ${seed}: placed in ${placed.toFixed(0)} m²`);
    if (Number.isFinite(placed)) found += 1;
  }
  assert.ok(found >= 3 && allowed > 100 && refused > 100, `${found} phones found, ${allowed} allowed, ${refused} refused: the test means something only with plenty of each`);
});

test("nor can several organisations that share every answer", async () => {
  const zones: RegisteredZone[] = [];
  for (let i = -3; i <= 3; i += 1) for (let j = -3; j <= 3; j += 1) zones.push(zone(`z-${i + 3}-${j + 3}`, (18_922 + i) / 1000, (72_835 + j) / 1000, 150));
  const metres = 80;
  let [found, withheld] = [0, 0];
  for (let seed = 1; seed <= 4; seed += 1) {
    const { guard, desk, rival } = await world({ zones, policy: { pooledMetres: metres } });
    const next = numbers(seed * 104_729);
    const home = { lat: 18.922 + (next() - 0.5) / 500, lon: 72.835 + (next() - 0.5) / 500 };
    const order = [...zones, ...zones].map((z, i) => ({ z, asker: i % 2 ? desk : rival, place: next() })).sort((a, b) => a.place - b.place);
    let at = T0;
    for (const { z, asker } of order) {
      at += DAY / 10 + 1;
      const { x, y } = offsetMetres(z, home);
      const ruling = await answer(guard, await ask(asker, z, at), Math.hypot(x, y) <= z.radiusMetres ? "yes" : "no");
      if (ruling.action === "withhold") withheld += 1;
    }
    const placed = guard.placingByAll();
    assert.ok(placed >= Math.PI * metres ** 2 * 0.98, `seed ${seed}: placed in ${placed.toFixed(0)} m²`);
    if (Number.isFinite(placed)) found += 1;
  }
  assert.ok(found >= 2 && withheld > 20, `${found} phones found, ${withheld} answers withheld: the test means something only with plenty of each`);
});
