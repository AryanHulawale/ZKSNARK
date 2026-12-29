// The demos' stories: what each adds to the rules, and who stands where.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changesBetween, nextEdition, type Draft } from "../packages/core/src/draft.ts";
import { contains, encodePoint, isInside, metresBetween, zoneFor } from "../packages/core/src/geo.ts";
import { FEWEST_PHONES, LEAST_SHOWN } from "../packages/core/src/headcount.ts";
import { CHECKS } from "../packages/core/src/integrity.ts";
import { DEFAULT_POLICY, GRID_STEPS, registryProblem, SLUG, type Policy } from "../packages/core/src/registry.ts";
import { SCENES } from "../apps/web/src/demo/scenes.ts";
import { demoZones, hasDemo, MOVED_IN_SECONDS, placeOf, withDemo, withoutDemo } from "../apps/web/src/demo/story.ts";
import { INDUSTRIES } from "../apps/web/src/industries/list.ts";
import { SETUPS, setUpFor } from "../apps/web/src/industries/setups.ts";

const NOW = 1_766_300_000;
const KEY = "A".repeat(87);
const EMPTY: Draft = { policy: DEFAULT_POLICY, zones: [], verifiers: [] };
const POLICIES: Policy[] = GRID_STEPS.flatMap((gridStep) =>
  [50, 100, 108, 230, 700, 2000].map((minRadiusMetres) => ({ ...DEFAULT_POLICY, gridStep, minRadiusMetres, narrowestMetres: 50 })),
);
const EVERY = INDUSTRIES.map(({ id }) => ({ id, scene: SCENES[id], policies: [...POLICIES, setUpFor(EMPTY, SETUPS[id]).policy] }));

test("a demo's zones fit whatever limits the admin has set", () => {
  for (const { id, scene, policies } of EVERY) {
    for (const policy of policies) {
      const about = `${id}, grid ${policy.gridStep}, radius ${policy.minRadiusMetres}`;
      const draft = withDemo({ ...EMPTY, policy }, scene, KEY, NOW);
      assert.equal(registryProblem(nextEdition(draft, 0, NOW)), undefined, about);
      const { inner, outer } = demoZones(scene, policy);
      assert.ok(contains(outer, inner), about);
      assert.deepEqual(draft.zones, [inner, outer]);
    }
  }
});

test("everyone is where the story says", () => {
  for (const { id, scene, policies } of EVERY) {
    for (const policy of policies) {
      const { inner, outer } = demoZones(scene, policy);
      for (const person of scene.people) {
        const about = `${id}: ${person.name}, grid ${policy.gridStep}, radius ${policy.minRadiusMetres}`;
        const [at, before] = [encodePoint(...placeOf(inner, person)), encodePoint(...placeOf(inner, person, "before"))];
        const where = isInside(at, zoneFor(inner)) ? "in" : isInside(at, zoneFor(outer)) ? "near" : "away";
        assert.equal(where, person.where, about);
        const speed = metresBetween(at, before) / MOVED_IN_SECONDS;
        if (person.before === "far") assert.ok(speed > 2 * CHECKS.maxSpeed, `${about} got there faster than any road allows`);
        else if (person.before === "near") assert.ok(!isInside(before, zoneFor(inner)) && speed < 0.8 * CHECKS.maxSpeed, `${about} came in from just outside`);
        else assert.equal(speed, 0, about);
      }
    }
  }
});

test("each story can be told with its people", () => {
  for (const { id, scene } of EVERY) {
    const { people } = scene;
    assert.equal(new Set(people.map((p) => p.name[0])).size, people.length, `${id}: the map shows first letters`);
    const honest = people.filter((p) => p.where === "in" && !p.hides && !p.before);
    assert.ok(honest.length >= 1 && honest.length < people.length, id);
    if (scene.counts) assert.ok(people.length >= FEWEST_PHONES && honest.length >= LEAST_SHOWN, `${id}: enough for a headcount to show a number`);
    if (scene.parts > 1) assert.ok(people.some((p) => p.before === "near"), `${id}: somebody who wasn't there all along`);
  }
  const all = EVERY.flatMap(({ scene }) => [scene.verifierId, scene.inner.id, scene.outer.id]);
  assert.equal(new Set(all).size, all.length, "no two demos share an account or a zone");
  for (const id of all) assert.ok(SLUG.test(id) && id.startsWith("demo-"), id);
});

test("starting a demo again changes nothing in the rules, and taking it out leaves the rest as it was", () => {
  const own: Draft = {
    policy: { ...DEFAULT_POLICY, budget: 20 },
    zones: [{ zoneId: "office", name: "Office", lat: 18.921, lon: 72.834, radiusMetres: 150 }],
    verifiers: [{ verifierId: "front-desk", name: "Front desk", organisation: "demo  college", purposes: ["Visits"], publicKey: "B".repeat(87), expiresAt: NOW + 9e6 }],
  };
  assert.equal(hasDemo(own), false);
  for (const { id, scene } of EVERY) {
    const once = withDemo(own, scene, KEY, NOW);
    assert.equal(hasDemo(once), true, id);
    assert.equal(registryProblem(nextEdition(once, 3, NOW)), undefined, "an organisation has one spelling: the one already there");
    assert.deepEqual(changesBetween(once, withDemo(once, scene, KEY, NOW + 3600)), [], id);
    assert.deepEqual(withoutDemo(once), own, id);
  }

  const { education: scene, security: other } = SCENES;
  const once = withDemo(own, scene, KEY, NOW);
  const newKey = withDemo(once, scene, "C".repeat(87), NOW + 3600);
  assert.deepEqual(changesBetween(once, newKey).map((c) => c.what), ["verifier"]);
  const months = NOW + 170 * 86_400;
  assert.ok(withDemo(once, scene, KEY, months).verifiers.find((v) => v.verifierId === scene.verifierId)!.expiresAt > months + 30 * 86_400, "renewed before it runs out");
  assert.deepEqual(withDemo(once, other, KEY, NOW), withDemo(own, other, KEY, NOW), "one demo takes the place of another");
});
