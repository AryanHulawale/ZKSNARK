// The industries: the limits, words and purposes each one's setup fills in.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changesBetween, nextEdition, type Draft } from "../packages/core/src/draft.ts";
import { ABOUT_LENGTH, DEFAULT_POLICY, fullPolicy, isName, MAX_PURPOSES, registryProblem, SLUG, type Policy } from "../packages/core/src/registry.ts";
import { SCENES } from "../apps/web/src/demo/scenes.ts";
import { INDUSTRIES, industryAt } from "../apps/web/src/industries/list.ts";
import { SETUPS, setUpFor } from "../apps/web/src/industries/setups.ts";
import { ICONS } from "../apps/web/src/shared/icons.ts";
import { ADMIN_PARTS, INDUSTRY_PARTS, VERIFIER_PARTS } from "../apps/web/src/shell/places.ts";

const NOW = 1_766_300_000;
const EMPTY: Draft = { policy: DEFAULT_POLICY, zones: [], verifiers: [] };
const problem = (draft: Draft) => registryProblem(nextEdition(draft, 0, NOW));

test("every industry has an address, a picture, a setup and a demo", () => {
  assert.ok(INDUSTRIES.length >= 12);
  for (const list of [INDUSTRIES.map((i) => i.id), INDUSTRIES.map((i) => i.name)]) assert.equal(new Set(list).size, INDUSTRIES.length);
  for (const { id, name, icon, what } of INDUSTRIES) {
    assert.match(id, SLUG);
    assert.ok(icon in ICONS && what.length <= 60, name);
    assert.ok(SETUPS[id] && SCENES[id], name);
    assert.equal(industryAt(`/industries/${id}`)?.id, id);
  }
  assert.equal(industryAt("/industries"), undefined);
  assert.equal(industryAt("/industries/time-travel"), undefined);
  assert.deepEqual([Object.keys(SETUPS).length, Object.keys(SCENES).length], [INDUSTRIES.length, INDUSTRIES.length]);
});

test("its limits are ones the rules allow, and it says why each isn't the usual one", () => {
  const usual = fullPolicy(DEFAULT_POLICY);
  for (const { id, name } of INDUSTRIES) {
    const { limits, why } = SETUPS[id];
    assert.equal(problem(setUpFor(EMPTY, SETUPS[id])), undefined, name);
    for (const [field, value] of Object.entries(limits)) assert.notEqual(value, usual[field as keyof Policy], `${name} fills in the usual ${field}`);
    // The closest placing goes with the smallest zone, so it needs no reason of its own.
    const explained = Object.keys(limits).filter((field) => field !== "narrowestMetres");
    if (limits.narrowestMetres !== undefined) assert.equal(limits.narrowestMetres, limits.minRadiusMetres, name);
    assert.deepEqual(Object.keys(why).sort(), explained.sort(), name);
  }
});

test("its words fit where they go", () => {
  for (const { id, name } of INDUSTRIES) {
    const { purposes, notice, asks, mind } = SETUPS[id];
    assert.ok(purposes.length >= 1 && purposes.length <= MAX_PURPOSES && purposes.every(isName), name);
    assert.equal(new Set(purposes).size, purposes.length, name);
    const told = setUpFor(EMPTY, SETUPS[id], { name: "Lakeside", contact: "office@lakeside.example" });
    assert.equal(problem(told), undefined, name);
    assert.equal(told.about?.notice, notice);
    assert.ok(notice.length < ABOUT_LENGTH.notice / 2, `${name}: a notice nobody reads to the end`);
    assert.ok(asks.length === 3 && mind.length >= 2, name);
  }
});

test("setting up changes the limits and who runs it, and nothing else", () => {
  const draft: Draft = {
    policy: { ...DEFAULT_POLICY, budget: 3, keepDays: 30 },
    zones: [{ zoneId: "office", name: "Office", lat: 18.921, lon: 72.834, radiusMetres: 150 }],
    verifiers: [{ verifierId: "front-desk", name: "Front desk", organisation: "Office", purposes: ["Visits"], publicKey: "B".repeat(87), expiresAt: NOW + 9e6 }],
    about: { name: "Harbour Works", contact: "+91 22 5550 0100", notice: "Our own words." },
  };
  const next = setUpFor(draft, SETUPS["home-care"]);
  assert.deepEqual([next.zones, next.verifiers, next.about], [draft.zones, draft.verifiers, draft.about]);
  assert.deepEqual(next.policy, { ...fullPolicy(DEFAULT_POLICY), ...SETUPS["home-care"].limits }, "every limit is the industry's or the usual one, whatever it was before");
  assert.deepEqual(changesBetween(setUpFor(next, SETUPS["home-care"]), next), [], "doing it twice changes nothing");

  const renamed = setUpFor(draft, SETUPS["home-care"], { name: "Lakeside Home Care", contact: "+91 22 5550 0199" });
  assert.deepEqual(renamed.about, { name: "Lakeside Home Care", contact: "+91 22 5550 0199", notice: "Our own words." }, "words that are there already stay");
  const silent = setUpFor(draft, SETUPS["home-care"], { name: "Lakeside Home Care", contact: "+91 22 5550 0199", notice: " " });
  assert.deepEqual(silent.about, { name: "Lakeside Home Care", contact: "+91 22 5550 0199" }, "and can be left out");
});

test("each question leads to a screen of the app", () => {
  const places = new Set([...VERIFIER_PARTS, ...ADMIN_PARTS, ...INDUSTRY_PARTS].map((p) => p.to).concat("/site", "/check"));
  for (const { id, name } of INDUSTRIES) {
    for (const { ask, to } of SETUPS[id].asks) assert.ok(places.has(to) && ask.endsWith("?"), `${name}: ${ask}`);
    assert.ok(places.has(`/industries/${id}`), `${name} can be gone to by its name`);
  }
});

test("zones that are there already stay good, whatever the setup would like", () => {
  const small = { zoneId: "gate", name: "Gate", lat: 18.9215, lon: 72.8345, radiusMetres: 60 }; // on the finest grid only
  const draft: Draft = { ...EMPTY, policy: { ...DEFAULT_POLICY, gridStep: 500, minRadiusMetres: 60, narrowestMetres: 60, pooledMetres: 50 }, zones: [small] };
  assert.equal(problem(draft), undefined);
  for (const { id, name } of INDUSTRIES) {
    const next = setUpFor(draft, SETUPS[id]);
    assert.equal(problem(next), undefined, name);
    assert.deepEqual(next.zones, [small]);
    assert.equal(next.policy.budget, SETUPS[id].limits.budget ?? DEFAULT_POLICY.budget, name);
  }
  // Only what has to give way does: this zone fits every grid, and is only too small.
  const onAnyGrid: Draft = { ...EMPTY, policy: { ...DEFAULT_POLICY, minRadiusMetres: 150 }, zones: [{ ...small, lat: 18.92, lon: 72.83, radiusMetres: 150 }] };
  const { policy } = setUpFor(onAnyGrid, SETUPS.regions);
  assert.deepEqual([policy.gridStep, policy.minRadiusMetres, policy.narrowestMetres, policy.pooledMetres], [SETUPS.regions.limits.gridStep, 150, 150, 150]);
});
