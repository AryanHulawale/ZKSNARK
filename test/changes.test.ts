// How a change to the rules reads, before it is published.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changesBetween, type Draft } from "../packages/core/src/draft.ts";
import { DEFAULT_POLICY, fullPolicy, type Policy } from "../packages/core/src/registry.ts";
import { listed, POLICY_NAMES, policyValue } from "../apps/web/src/shared/changes.ts";

const BEFORE: Draft = { policy: fullPolicy(DEFAULT_POLICY), zones: [], verifiers: [] };
const texts = (after: Partial<Draft>) => changesBetween(BEFORE, { ...BEFORE, ...after }).map((c) => listed(c).text);
const limit = (patch: Partial<Policy>) => texts({ policy: { ...BEFORE.policy, ...patch } })[0];

test("a changed limit says what it was and what it becomes", () => {
  assert.equal(limit({ budget: 24 }), "Questions a day from 10 to 24");
  assert.equal(limit({ minRadiusMetres: 75 }), "Smallest zone from 100 m to 75 m");
  assert.equal(limit({ gridStep: 10_000 }), "Grid spacing from 0.001°, about 111 m to 0.01°, about 1110 m");
  assert.equal(limit({ phoneDays: 7 }), "Phones remember from 1 day to 7 days");
  assert.equal(limit({ acceptLate: true }), "Late records from refused to taken and marked");
  assert.equal(limit({ refusals: "uniform" }), "Refusals from say why to read as no proof");
  assert.equal(limit({ pooledMetres: 0 }), "All together from 50 m to no limit");
  for (const field of Object.keys(BEFORE.policy) as (keyof Policy)[]) assert.ok(POLICY_NAMES[field] && policyValue(field, BEFORE.policy[field]!), field);
});

test("so do a zone, a verifier, and who runs this", () => {
  const zone = { zoneId: "hall", name: "Hall", lat: 18.92, lon: 72.83, radiusMetres: 100 };
  const verifier = { verifierId: "desk", name: "Front desk", organisation: "College", purposes: ["Attendance", "Exam"], publicKey: "B".repeat(87), expiresAt: 1_781_000_000 };
  assert.deepEqual(texts({ zones: [zone] }), ["Hall added"]);
  assert.match(texts({ verifiers: [verifier] })[0], /^Front desk approved until .+, for Attendance, Exam$/);
  assert.deepEqual(texts({ about: { name: "College", contact: "office@college.example", notice: "Ask us." } }), ["Who runs this: College, office@college.example, with a notice"]);
  assert.deepEqual(changesBetween({ ...BEFORE, zones: [zone] }, BEFORE).map((c) => listed(c).text), ["Hall removed"]);
});
