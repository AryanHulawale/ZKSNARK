// Remembered places: GPS never gives the same spot twice, so without them every night's
// answers would be about a slightly different spot, and together they would tell more
// than any one of them. A phone that stays somewhere answers from one remembered spot.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePoint, metresBetween, type Point } from "../packages/core/src/geo.ts";
import { Places } from "../packages/core/src/places.ts";

const T0 = 1_766_300_000;
const DAY = 86_400;
const HOME = { lat: 18.922, lon: 72.835 };
const spot = (north: number, east: number): Point => encodePoint(HOME.lat + north / 110_700, HOME.lon + east / 105_300);

// The same numbers on every run, spread like GPS error.
function noise(seed: number, metres: number) {
  let state = seed;
  const next = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  return () => {
    const [turn, far] = [next() * 2 * Math.PI, metres * Math.sqrt(-2 * Math.log(next()))];
    return [far * Math.cos(turn), far * Math.sin(turn)] as const;
  };
}

// A fix every 10 s around a spot, and the different spots the phone would answer from.
function stay(places: Places, from: number, seconds: number, at: readonly [number, number], error: () => readonly [number, number]) {
  const spots = new Map<string, Point>();
  for (let t = from; t < from + seconds; t += 10) {
    const [north, east] = error();
    const p = places.settle(spot(at[0] + north, at[1] + east), t);
    spots.set(`${p.lat},${p.lon}`, p);
  }
  return [...spots.values()];
}

test("a phone that stays somewhere soon answers from one spot, close to where it is", () => {
  const places = new Places();
  const error = noise(7, 8);
  stay(places, T0, 300, [0, 0], error); // the first minutes at a new place
  const later = stay(places, T0 + 300, 8 * 3600, [0, 0], error);
  assert.equal(later.length, 1);
  assert.ok(metresBetween(later[0], spot(0, 0)) < 15, `${metresBetween(later[0], spot(0, 0))} m off`);
});

test("it is the same spot the next night, and every night after", () => {
  const places = new Places();
  const error = noise(11, 10);
  stay(places, T0, 3600, [0, 0], error);
  const [home] = stay(places, T0 + 3600, 60, [0, 0], error);
  for (let night = 1; night <= 14; night += 1) {
    stay(places, T0 + night * DAY - 12 * 3600, 3600, [4000, 0], error); // a day at work, 4 km away
    const spots = stay(places, T0 + night * DAY, 3600, [0, 0], error);
    assert.deepEqual(spots, [home], `night ${night}`);
  }
});

test("a phone on the move is recorded where it is, not at places on its way", () => {
  const places = new Places();
  for (let k = 0; k < 60; k += 1) {
    const here = spot(k * 14, 0); // 1.4 m/s
    const there = places.settle(here, T0 + k * 10);
    assert.deepEqual(there, here, `${k * 14} m along`);
  }
  assert.equal(places.state.places.length, 0);
});

test("it leaves a place once it is well clear of it, not when one fix strays", () => {
  const places = new Places();
  stay(places, T0, 600, [0, 0], () => [0, 0]);
  const home = spot(0, 0);
  assert.deepEqual(places.settle(spot(70, 0), T0 + 610), home, "70 m off is still home");
  const away = spot(80, 0);
  assert.deepEqual(places.settle(away, T0 + 620), away);
  assert.deepEqual(places.settle(spot(60, 0), T0 + 630), spot(60, 0), "having left, 60 m off isn't home yet");
  assert.deepEqual(places.settle(spot(45, 0), T0 + 640), home);
});

test("two places near each other: the phone settles in the nearer one", () => {
  const places = new Places();
  stay(places, T0, 600, [0, 0], () => [0, 0]);
  stay(places, T0 + 600, 600, [0, 90], () => [0, 0]);
  assert.equal(places.state.places.length, 2);
  stay(places, T0 + 1200, 100, [2000, 0], () => [0, 0]);
  assert.deepEqual(places.settle(spot(0, 47), T0 + 1300), spot(0, 90));
});

test("a short stop is forgotten after a day, a regular place only after months without a visit", () => {
  const places = new Places();
  stay(places, T0, 220, [3000, 0], () => [0, 0]); // under four minutes at a shop
  stay(places, T0 + 1000, 3600, [0, 0], () => [0, 0]);
  assert.equal(places.state.places.length, 2);
  stay(places, T0 + DAY + 2000, 60, [6000, 0], () => [0, 0]);
  assert.equal(places.state.places.length, 1);
  stay(places, T0 + 89 * DAY, 60, [6000, 0], () => [0, 0]);
  assert.equal(places.state.places.length, 1);
  stay(places, T0 + 92 * DAY, 60, [6000, 0], () => [0, 0]);
  assert.equal(places.state.places.length, 0);
});

test("remembered places survive a save and restore, in the middle of a stay too", () => {
  const places = new Places();
  stay(places, T0, 100, [0, 0], () => [0, 0]);
  const halfway = new Places(structuredClone(places.state));
  stay(halfway, T0 + 100, 200, [5, 5], () => [0, 0]);
  assert.equal(halfway.state.places.length, 1);
  const reopened = new Places(structuredClone(halfway.state));
  assert.deepEqual(reopened.settle(spot(20, 0), T0 + 300), halfway.settle(spot(20, 0), T0 + 300));
});

test("fixes far apart in time don't add up to a stay", () => {
  const places = new Places();
  for (let k = 0; k < 10; k += 1) places.settle(spot(0, 0), T0 + k * 900); // every 15 minutes
  assert.equal(places.state.places.length, 0);
});
