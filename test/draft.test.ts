// The admin console's draft of the next edition: what it starts from, what it changes,
// and the ids and grid positions it gives zones.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changesBetween, circleAround, draftFrom, idFrom, movedOnto, nextEdition, purposesFrom, reshaped, snapZones, squareAround, type Draft } from "../packages/core/src/draft.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { contains, sameShape, shapeWith, type Shape } from "../packages/core/src/geo.ts";
import { DEFAULT_POLICY, GRID_STEPS, registryProblem, snapToGrid, type Credential, type Policy, type RegisteredZone, type Registry } from "../packages/core/src/registry.ts";
import { DAY, SITE, T0 } from "./helpers.ts";

const { publicKey } = await createDeviceKeys();
const { publicKey: anotherKey } = await createDeviceKeys();
const DESK: Credential = { verifierId: "site-a-desk", name: "Site A desk", organisation: "Site A", purposes: ["Attendance"], publicKey, expiresAt: T0 + DAY };
const COLABA: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 };
const published: Registry = { version: 4, issuedAt: T0, policy: { ...DEFAULT_POLICY, budget: 7 }, zones: [SITE, COLABA], verifiers: [DESK] };

test("a draft starts as the edition in force, and publishes as the next one", () => {
  const draft = draftFrom(published, null);
  assert.deepEqual(draft, { policy: published.policy, zones: published.zones, verifiers: published.verifiers });
  assert.deepEqual(nextEdition(draft, 4, T0 + 9), { version: 5, issuedAt: T0 + 9, ...draft });
  assert.deepEqual(nextEdition(draft, 4, T0 + 9, DESK.publicKey), { version: 5, issuedAt: T0 + 9, ...draft, logKey: DESK.publicKey }, "naming the key of the server's log");
  assert.deepEqual(draftFrom(null, null), { policy: DEFAULT_POLICY, zones: [], verifiers: [] });
  assert.equal(registryProblem(nextEdition(draftFrom(null, null), 0, T0)), undefined, "even an empty first edition is sound");
});

test("a new authorizer starts from the old one's zones and limits, but has to approve every verifier itself", () => {
  assert.deepEqual(draftFrom(null, published), { policy: published.policy, zones: published.zones, verifiers: [] });
});

test("a draft lists each zone, verifier and limit it changes", () => {
  const before = draftFrom(published, null);
  const after: Draft = {
    policy: { ...before.policy, budget: 20, refusals: "uniform" },
    zones: [{ ...SITE, radiusMetres: 150 }, { ...COLABA, zoneId: "worli", name: "Worli" }],
    verifiers: [{ ...DESK, expiresAt: T0 + 9 * DAY }],
  };
  assert.deepEqual(changesBetween(before, after), [
    { what: "zone", kind: "changed", item: after.zones[0] },
    { what: "zone", kind: "added", item: after.zones[1] },
    { what: "zone", kind: "removed", item: COLABA },
    { what: "verifier", kind: "changed", item: after.verifiers[0] },
    { what: "policy", field: "budget", from: 7, to: 20 },
    { what: "policy", field: "refusals", from: "explained", to: "uniform" },
  ]);
  assert.deepEqual(changesBetween(before, { ...before, verifiers: [] }), [{ what: "verifier", kind: "removed", item: DESK }]);
});

// The admin's key may be in two browsers, by its recovery file.
test("changes made to one edition can be moved onto a later one, which keeps the rest of its own", () => {
  const before = draftFrom(published, null);
  const mine: Draft = {
    policy: { ...before.policy, budget: 20 },
    zones: [{ ...SITE, radiusMetres: 150 }, { ...COLABA, zoneId: "worli", name: "Worli" }], // Colaba taken out
    verifiers: before.verifiers,
    about: { name: "Site A", contact: "" },
  };
  const elsewhere: RegisteredZone = { ...COLABA, zoneId: "bandra", name: "Bandra" };
  const theirs: Draft = { policy: { ...before.policy, refusals: "uniform" }, zones: [{ ...SITE, name: "Site A, gate 1" }, COLABA, elsewhere], verifiers: [{ ...DESK, expiresAt: T0 + 9 * DAY }] };
  const both = movedOnto(mine, before, theirs);
  assert.deepEqual(both, {
    policy: { ...before.policy, budget: 20, refusals: "uniform" },
    zones: [mine.zones[0], elsewhere, mine.zones[1]], // of a zone that both changed, this browser's
    verifiers: theirs.verifiers,
    about: mine.about,
  });
  assert.deepEqual(changesBetween(theirs, both), changesBetween(before, mine), "the same changes are left to publish");
  assert.deepEqual(movedOnto(before, before, theirs), theirs, "none stay none");
  assert.deepEqual(movedOnto({ ...theirs, about: undefined }, { ...theirs, about: mine.about }, { ...before, about: mine.about }), before, "and what was taken away is gone");
});

// The authorizer reads this list, then signs: whatever it leaves out is signed unseen.
test("a change to any one field is listed", () => {
  const before = draftFrom(published, null);
  const corners = [{ lat: 18.92, lon: 72.833 }, { lat: 18.92, lon: 72.837 }, { lat: 18.924, lon: 72.835 }];
  const zone: Required<Omit<RegisteredZone, "zoneId">> = { name: "Site B", lat: 18.923, lon: 72.836, radiusMetres: 101, corners, siteKey: anotherKey };
  for (const [field, value] of Object.entries(zone)) {
    const item = { ...SITE, [field]: value };
    assert.deepEqual(changesBetween(before, { ...before, zones: [item, COLABA] }), [{ what: "zone", kind: "changed", item }], field);
  }
  const desk: Omit<Credential, "verifierId"> = { name: "Another desk", organisation: "Site B", purposes: ["Attendance", "Visits"], publicKey: anotherKey, expiresAt: T0 + 2 * DAY };
  for (const [field, value] of Object.entries(desk)) {
    const item = { ...DESK, [field]: value };
    assert.deepEqual(changesBetween(before, { ...before, verifiers: [item] }), [{ what: "verifier", kind: "changed", item }], field);
  }
  const policy: Policy = { gridStep: 500, minRadiusMetres: 90, budget: 8, narrowestMetres: 60, pooledMetres: 40, refusals: "uniform" };
  for (const [field, to] of Object.entries(policy)) {
    const from = before.policy[field as keyof Policy];
    assert.deepEqual(changesBetween(before, { ...before, policy: { ...before.policy, [field]: to } }), [{ what: "policy", field, from, to }]);
  }
});

test("a draft that changes nothing lists nothing, whatever order its fields or zones are in", () => {
  const { radiusMetres, lon, lat, name, zoneId } = SITE;
  const same: Draft = { ...draftFrom(published, null), zones: [COLABA, { radiusMetres, lon, lat, name, zoneId }] };
  assert.deepEqual(changesBetween(draftFrom(published, null), same), []);
});

test("a zone's id is made from its name, and no two zones get the same one", () => {
  assert.equal(idFrom("Gateway of India", [], "zone"), "gateway-of-india");
  assert.equal(idFrom("Gateway of India", ["gateway-of-india"], "zone"), "gateway-of-india-2");
  assert.equal(idFrom("  Café №9! ", [], "zone"), "cafe-no9");
  assert.equal(idFrom("Médiathèque", [], "zone"), "mediatheque");
  assert.equal(idFrom("गेटवे", [], "verifier"), "verifier");
  for (const name of ["", "A", "गेटवे", "-", "x".repeat(80), `${"y".repeat(39)} z`]) {
    const taken: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const id = idFrom(name, taken, "zone");
      assert.ok(!taken.includes(id), `${id} given twice`);
      assert.equal(registryProblem({ ...published, zones: [{ ...SITE, zoneId: id }] }), undefined, `${JSON.stringify(name)} gave ${id}`);
      taken.push(id);
    }
  }
});

test("on a new grid, each zone moves to the nearest crossing and keeps everything else", () => {
  const zones = [SITE, { ...COLABA, lat: 18.9241 }];
  const coarse = { ...published, policy: { ...published.policy, gridStep: 5000 }, zones };
  assert.match(registryProblem(coarse) ?? "", /grid crossing/);
  const snapped = snapZones(zones, 5000);
  assert.deepEqual(snapped, [{ ...SITE, lat: 18.92, lon: 72.835 }, { ...COLABA, lat: 18.925, lon: 72.835 }]);
  assert.equal(registryProblem({ ...coarse, zones: snapped }), undefined);
});

test("on a new grid, a shape's corners each move to the nearest crossing, and its circle follows", () => {
  const area = shapeWith([{ lat: 18.911, lon: 72.811 }, { lat: 18.911, lon: 72.829 }, { lat: 18.929, lon: 72.829 }, { lat: 18.929, lon: 72.811 }]);
  const shape: RegisteredZone = { zoneId: "block", name: "Block", siteKey: anotherKey, ...area };
  const [snapped] = snapZones([shape], 5000);
  assert.deepEqual(snapped, { zoneId: "block", name: "Block", siteKey: anotherKey, ...shapeWith([{ lat: 18.91, lon: 72.81 }, { lat: 18.91, lon: 72.83 }, { lat: 18.93, lon: 72.83 }, { lat: 18.93, lon: 72.81 }]) });
  assert.equal(registryProblem({ ...published, policy: { ...published.policy, gridStep: 5000 }, zones: [snapped], verifiers: [] }), undefined);
  // A shape so small that its corners meet stays as it is, and the rules say what's wrong with it.
  const small: RegisteredZone = { zoneId: "small", name: "Small", ...shapeWith([{ lat: 18.911, lon: 72.811 }, { lat: 18.911, lon: 72.812 }, { lat: 18.912, lon: 72.812 }]) };
  assert.deepEqual(snapZones([small], 10_000), [small]);
});

test("a circle turns into a shape around it with its corners on the grid, and back", () => {
  for (const [lat, lon] of [[18.922, 72.835], [55.751, 37.618], [-33.857, 151.215]]) {
    for (const gridStep of GRID_STEPS) {
      const circle = { ...snapToGrid(lat, lon, gridStep), radiusMetres: 180 };
      const shape = squareAround(circle, gridStep);
      assert.equal(shape.corners!.length, 4);
      assert.ok(contains(shape, circle), `${gridStep} at ${lat}`);
      const zone = { zoneId: "zone-a", name: "A", ...shape };
      const draft = { policy: { ...DEFAULT_POLICY, gridStep, minRadiusMetres: 180 }, zones: [zone], verifiers: [] };
      assert.equal(registryProblem(nextEdition(draft, 0, 1)), undefined, `${gridStep} at ${lat}`);

      const back = circleAround(shape, gridStep);
      assert.ok(!("corners" in back));
      assert.ok(contains(back, shape), "nothing of the shape is lost");
      assert.equal(registryProblem(nextEdition({ ...draft, zones: [{ zoneId: "zone-a", name: "A", ...back }] }, 0, 1)), undefined);
    }
  }
});

test("a click stretches a shape to a crossing, takes a corner away, or says why not", () => {
  const at = (x: number, y: number) => ({ lat: 18.92 + y / 1000, lon: 72.83 + x / 1000 });
  const square = shapeWith([at(0, 0), at(4, 0), at(4, 4), at(0, 4)]);
  const house = reshaped(square, at(2, 6));
  assert.ok(typeof house !== "string");
  assert.equal(house.corners!.length, 5);
  assert.ok(sameShape(reshaped(house, at(2, 6)) as Shape, square), "a second click there takes it away again");
  assert.match(reshaped(square, at(2, 2)) as string, /already inside/);
  assert.match(reshaped(square, at(2, 0)) as string, /already inside/, "on the edge");
  assert.match(reshaped(shapeWith([at(0, 0), at(4, 0), at(0, 4)]), at(0, 0)) as string, /three corners/);
  const round = shapeWith([at(1, 0), at(4, 0), at(6, 1), at(7, 4), at(6, 7), at(3, 8), at(1, 7), at(0, 3)]);
  assert.equal(round.corners!.length, 8);
  assert.match(reshaped(round, at(0, 1)) as string, /at most 8 corners/);
});

test("purposes are typed with commas between them", () => {
  assert.deepEqual(purposesFrom("Attendance,  Site  security , attendance,,"), ["Attendance", "Site security"]);
  assert.deepEqual(purposesFrom(" , "), []);
});
