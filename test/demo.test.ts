// The demo's story: what it adds to the rules, and who stands where.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changesBetween, nextEdition, type Draft } from "../packages/core/src/draft.ts";
import { contains, encodePoint, isInside, metresBetween, zoneFor } from "../packages/core/src/geo.ts";
import { CHECKS } from "../packages/core/src/integrity.ts";
import { DEFAULT_POLICY, GRID_STEPS, registryProblem, type Policy } from "../packages/core/src/registry.ts";
import { demoZones, hasDemo, PEOPLE, placeOf, VERIFIER_ID, withDemo, withoutDemo } from "../apps/web/src/demo/story.ts";

const NOW = 1_766_300_000;
const KEY = "A".repeat(87);
const POLICIES: Policy[] = GRID_STEPS.flatMap((gridStep) =>
  [50, 100, 108, 230, 700, 2000].map((minRadiusMetres) => ({ ...DEFAULT_POLICY, gridStep, minRadiusMetres, narrowestMetres: 50 })),
);

test("the demo's zones fit whatever limits the admin has set", () => {
  for (const policy of POLICIES) {
    const about = `grid ${policy.gridStep}, radius ${policy.minRadiusMetres}`;
    const draft = withDemo({ policy, zones: [], verifiers: [] }, KEY, NOW);
    assert.equal(registryProblem(nextEdition(draft, 0, NOW)), undefined, about);
    const { hall, campus } = demoZones(policy);
    assert.ok(contains(campus, hall), about);
    assert.deepEqual(draft.zones, [hall, campus]);
  }
});

test("everyone in the demo is where the story says", () => {
  for (const policy of POLICIES) {
    const { hall, campus } = demoZones(policy);
    for (const person of PEOPLE) {
      const at = encodePoint(...placeOf(hall, person));
      const where = isInside(at, zoneFor(hall)) ? "hall" : isInside(at, zoneFor(campus)) ? "campus" : "away";
      assert.equal(where, person.where, `${person.name}, grid ${policy.gridStep}, radius ${policy.minRadiusMetres}`);
    }
  }
  const honest = PEOPLE.filter((p) => p.where === "hall" && !p.hidesHall && !p.fakes);
  assert.equal(honest.length, 6, "enough for a headcount to show a number");
  assert.equal(new Set(PEOPLE.map((p) => p.name)).size, PEOPLE.length);
});

test("whoever fakes being in the hall got there faster than any road allows", () => {
  const faker = PEOPLE.find((p) => p.fakes)!;
  const { hall } = demoZones(DEFAULT_POLICY);
  const [from, to] = [encodePoint(...placeOf(hall, faker, "before")), encodePoint(...placeOf(hall, faker))];
  assert.ok(metresBetween(from, to) / 30 > 2 * CHECKS.maxSpeed);
});

test("starting the demo again changes nothing in the rules, and taking it out leaves the rest as it was", () => {
  const own: Draft = {
    policy: { ...DEFAULT_POLICY, budget: 20 },
    zones: [{ zoneId: "office", name: "Office", lat: 18.921, lon: 72.834, radiusMetres: 150 }],
    verifiers: [{ verifierId: "front-desk", name: "Front desk", organisation: "demo  college", purposes: ["Visits"], publicKey: "B".repeat(87), expiresAt: NOW + 9e6 }],
  };
  assert.equal(hasDemo(own), false);
  const once = withDemo(own, KEY, NOW);
  assert.equal(hasDemo(once), true);
  assert.equal(registryProblem(nextEdition(once, 3, NOW)), undefined, "an organisation has one spelling: the one already there");
  assert.deepEqual(changesBetween(once, withDemo(once, KEY, NOW + 3600)), []);
  assert.deepEqual(withoutDemo(once), own);

  const newKey = withDemo(once, "C".repeat(87), NOW + 3600);
  assert.deepEqual(changesBetween(once, newKey).map((c) => c.what), ["verifier"]);
  const months = NOW + 170 * 86_400;
  assert.ok(withDemo(once, KEY, months).verifiers.find((v) => v.verifierId === VERIFIER_ID)!.expiresAt > months + 30 * 86_400, "renewed before it runs out");
});
