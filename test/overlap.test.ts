// Overlap tracking: how small an area answers can place a phone in when they are put
// together. Checked against the exact area of two overlapping circles, and against an
// independent count of points on a grid.

import { test } from "node:test";
import assert from "node:assert/strict";
import { closestPlacing, narrowestAfter, type Told } from "../packages/core/src/overlap.ts";
import { encodePoint, isInside, offsetMetres, shapeWith, zoneFor, type Circle, type Shape } from "../packages/core/src/geo.ts";

const SITE = { lat: 18.922, lon: 72.835 };
const degree = offsetMetres(SITE, { lat: SITE.lat + 1, lon: SITE.lon + 1 });
const [NORTH, EAST] = [1 / degree.y, 1 / degree.x]; // degrees of latitude and of longitude per metre here

// A circle `east` and `north` metres from the site.
const at = (east: number, north: number, radiusMetres: number): Circle => ({ lat: SITE.lat + north * NORTH, lon: SITE.lon + east * EAST, radiusMetres });
const yes = (zone: Shape): Told => ({ zone, yes: true, no: false });
const no = (zone: Shape): Told => ({ zone, yes: false, no: true });
// A rectangle from `west` to `east` and from `south` to `north`, in metres from the site.
const box = (west: number, east: number, south: number, north: number): Shape =>
  shapeWith([[west, south], [east, south], [east, north], [west, north]].map(([x, y]) => ({ lat: SITE.lat + y * NORTH, lon: SITE.lon + x * EAST })));

const disc = (r: number) => Math.PI * r * r;
// The area two circles share, d metres apart.
function lens(d: number, r: number, s: number): number {
  if (d >= r + s) return 0;
  if (d <= Math.abs(r - s)) return disc(Math.min(r, s));
  const part = (a: number, b: number) => a * a * Math.acos((d * d + a * a - b * b) / (2 * d * a));
  return part(r, s) + part(s, r) - Math.sqrt((-d + r + s) * (d + r - s) * (d - r + s) * (d + r + s)) / 2;
}

function assertArea(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) <= expected * 0.005 + 1, `${message ?? "area"}: got ${actual.toFixed(0)} m², expected ${expected.toFixed(0)} m²`);
}

test("a first question can place the phone in the zone itself, and no closer", () => {
  assertArea(narrowestAfter(at(0, 0, 150), []), disc(150));
});

test("asking the same question again tells the verifier nothing new, whatever the answer was", () => {
  const zone = at(0, 0, 150);
  assert.ok(narrowestAfter(zone, [yes(zone)]) >= disc(150) * 0.99);
  assert.ok(narrowestAfter(zone, [no(zone)]) >= disc(150) * 0.99);
  assert.ok(narrowestAfter(zone, [{ zone, yes: true, no: true }]) >= disc(150) * 0.99);
});

test("after a yes, a zone that partly overlaps can cut the area to the overlap or to what's left", () => {
  const [first, r] = [at(0, 0, 150), 150];
  const shared = lens(111, r, r);
  assertArea(narrowestAfter(at(111, 0, r), [yes(first)]), Math.min(shared, disc(r) - shared), "111 m apart");
  const little = lens(250, r, r);
  assertArea(narrowestAfter(at(0, 250, r), [yes(first)]), little, "250 m apart: a yes gives the small overlap");
  const most = lens(40, r, r);
  assertArea(narrowestAfter(at(40, 0, r), [yes(first)]), disc(r) - most, "40 m apart: a no gives the crescent left over");
});

test("after a no, only the part of the new zone outside the old one is left for a yes", () => {
  const r = 150;
  const shared = lens(60, r, r);
  assertArea(narrowestAfter(at(60, 0, r), [no(at(0, 0, r))]), disc(r) - shared);
});

test("an earlier no on the far side of a yes counts, though it doesn't touch the new zone", () => {
  // Yes for a 150 m circle; no for a large zone that covers all of its west side. A no for
  // the same on the east side would leave only the strip in between.
  const [middle, west, east] = [at(0, 0, 150), at(-1010, 0, 1000), at(1010, 0, 1000)];
  const strip = disc(150) - 2 * lens(1010, 150, 1000);
  assert.ok(strip < disc(60), `the strip is ${strip.toFixed(0)} m²`);
  assertArea(narrowestAfter(east, [yes(middle), no(west)]), strip);
});

test("an answer that earlier ones already rule out tells nothing new", () => {
  // Yes for A, and no for a zone that covers all that A and the new one share. Put together,
  // they already say no, so what counts is what the new answer adds to either of them alone.
  const [a, between, asked] = [at(0, 0, 150), at(100, 0, 125), at(200, 0, 150)];
  const expected = Math.min(lens(200, 150, 150), disc(150) - lens(100, 150, 125));
  assert.ok(expected > disc(60));
  assertArea(narrowestAfter(asked, [yes(a), no(between)]), expected);
});

test("a zone inside one already answered yes narrows it; one that contains it doesn't", () => {
  const [small, large] = [at(0, 0, 100), at(20, 0, 400)];
  assertArea(narrowestAfter(small, [yes(large)]), disc(100), "a yes to the small zone");
  assert.ok(narrowestAfter(large, [yes(small)]) >= disc(400) * 0.99, "the large zone is already implied");
  const nearlyAll = at(0, 0, 150);
  assertArea(narrowestAfter(at(0, 0, 140), [yes(nearlyAll)]), disc(150) - disc(140), "a no leaves a thin ring");
});

test("zones that don't touch never narrow each other", () => {
  const told = [yes(at(1000, 0, 200)), no(at(-900, 300, 150)), yes(at(0, 2000, 500))];
  assertArea(narrowestAfter(at(0, 0, 100), told), disc(100));
});

test("a yes somewhere else in between doesn't make it forget: home, work, home again", () => {
  const [home, work, nearHome] = [at(0, 0, 150), at(4000, 0, 300), at(200, 0, 150)];
  assertArea(narrowestAfter(nearHome, [yes(home), yes(work), no(at(3500, 100, 200))]), lens(200, 150, 150));
});

test("an earlier no given from somewhere else can't hide what a new one would give away", () => {
  // Yes for Z1 (at home). No for Z2, a neighbour of home, answered from work, so it says
  // nothing about home. Z3 covers all of Z1 except a sliver that lies inside Z2. Someone
  // who trusted the no would call a no to Z3 impossible; someone who knows where it came
  // from would learn the sliver.
  const [z1, z2, z3] = [at(0, 0, 150), at(190, 0, 150), at(-40, 0, 180)];
  const sliver = disc(150) - lens(40, 150, 180);
  assert.ok(sliver > 100 && sliver < 5000, `the sliver is ${sliver.toFixed(0)} m²`);
  assertArea(narrowestAfter(z3, [yes(z1), no(z2)]), sliver);
});

test("whatever a no left behind, a yes for the same zone still counts, and the other way round", () => {
  const moved: Told = { zone: at(0, 0, 150), yes: true, no: true }; // in, then out, or declined by hand
  const shared = lens(80, 150, 150);
  assertArea(narrowestAfter(at(80, 0, 150), [moved]), Math.min(shared, disc(150) - shared));
});

test("leftovers under a square metre count as nothing: two copies of a zone, or one touching from inside", () => {
  const zone = at(0, 0, 150);
  assert.ok(narrowestAfter(at(0, 0.0001, 150), [yes(zone)]) >= disc(150) * 0.99);
  assert.ok(narrowestAfter(at(0, 0, 150.001), [yes(zone)]) >= disc(150) * 0.99);
});

test("a small zone inside a very large one is still measured precisely", () => {
  assertArea(narrowestAfter(at(1200, -700, 100), [yes(at(0, 0, 5000))]), disc(100));
  const [edge, big] = [at(5000, 0, 100), at(0, 0, 5000)];
  assertArea(narrowestAfter(edge, [yes(big)]), Math.min(lens(5000, 100, 5000), disc(100)), "a small zone across the edge of a large one");
});

// ---------------- shapes with corners ----------------

test("a small zone cut by the edge of a very large circle is measured where the circuit cuts it", () => {
  const city = { ...SITE, radiusMetres: 50_000 };
  for (const turn of [0.8, 2.4, 4, 5.5]) {
    const { kLat, kLon } = zoneFor(city);
    const site = { lat: SITE.lat + (50_000 * Math.sin(turn)) / Number(kLat), lon: SITE.lon + (50_000 * Math.cos(turn)) / Number(kLon), radiusMetres: 150 };
    let [all, inCity] = [0, 0];
    for (let n = -150; n <= 150; n += 3) {
      for (let e = -150; e <= 150; e += 3) {
        const p = encodePoint(site.lat + n * NORTH, site.lon + e * EAST);
        if (!isInside(p, zoneFor(site))) continue;
        all += 1;
        if (isInside(p, zoneFor(city))) inCity += 1;
      }
    }
    const want = (Math.min(inCity, all - inCity) / all) * disc(150);
    const got = narrowestAfter(site, [yes(city)]);
    assert.ok(want > 0.4 * disc(150) && Math.abs(got / want - 1) < 0.03, `${got}, not ${want}`);
  }
});

test("a shape counts with its own area, not that of the circle around it", () => {
  assertArea(narrowestAfter(box(0, 300, 0, 200), []), 60_000);
  assertArea(closestPlacing([yes(box(0, 300, 0, 200))]), 60_000);
});

test("two shapes, or a shape and a circle, are measured where they meet", () => {
  const first = box(0, 300, 0, 200);
  assertArea(narrowestAfter(box(200, 500, 50, 400), [yes(first)]), 100 * 150, "they share a corner of 100 m by 150 m");
  assertArea(narrowestAfter(box(0, 270, 0, 200), [yes(first)]), 30 * 200, "a no would leave a 30 m strip");
  assertArea(narrowestAfter(at(0, 100, 100), [yes(first)]), disc(100) / 2, "half a circle on its edge");
  assertArea(narrowestAfter(first, [yes(at(0, 100, 100))]), disc(100) / 2, "and the other way round");
});

test("a slanted shape is measured as exactly as a straight one", () => {
  const corner = (x: number, y: number) => ({ lat: SITE.lat + y * NORTH, lon: SITE.lon + x * EAST });
  const diamond = shapeWith([corner(0, -200), corner(200, 0), corner(0, 200), corner(-200, 0)]);
  assertArea(narrowestAfter(diamond, []), 80_000);
  assertArea(narrowestAfter(box(0, 300, -300, 300), [yes(diamond)]), 40_000, "cut in half");
  const triangle = shapeWith([corner(-200, -200), corner(200, -200), corner(200, 200)]);
  assertArea(narrowestAfter(triangle, [yes(diamond)]), 40_000);
});

// ---------------- how close the answers so far place the phone ----------------

test("the closest the answers so far can place a phone: the smallest area they leave", () => {
  const [a, b] = [at(0, 0, 150), at(111, 0, 150)];
  const shared = lens(111, 150, 150);
  assert.equal(closestPlacing([]), Number.POSITIVE_INFINITY);
  assert.equal(closestPlacing([no(a), no(b)]), Number.POSITIVE_INFINITY, "a no alone places it nowhere");
  assertArea(closestPlacing([yes(a)]), disc(150));
  assertArea(closestPlacing([yes(a), yes(b)]), shared);
  assertArea(closestPlacing([yes(a), no(b)]), disc(150) - shared);
  assertArea(closestPlacing([yes(a), yes(at(3000, 0, 120))]), disc(120), "two places: the closer of the two");
});

// ---------------- the promise the limit makes ----------------

// An independent count, on a grid of points `step` metres apart: for every point, the
// answers that agree with it, and the area of all points that agree with those answers
// too. The smallest of these is the closest any choice of answers can place the phone.
function smallestByCounting(told: Told[], step: number, reach: number): number {
  const kinds = new Map<string, { agree: boolean[]; points: number; placed: boolean }>();
  for (let x = -reach; x <= reach; x += step) {
    for (let y = -reach; y <= reach; y += step) {
      const agree: boolean[] = [];
      let placed = false;
      for (const t of told) {
        const dx = x - (t.zone.lon - SITE.lon) / EAST;
        const dy = y - (t.zone.lat - SITE.lat) / NORTH;
        const inside = dx * dx + dy * dy <= t.zone.radiusMetres ** 2;
        agree.push(t.yes && inside, t.no && !inside);
        placed ||= t.yes && inside;
      }
      const key = agree.map(Number).join("");
      const kind = kinds.get(key) ?? { agree, points: 0, placed };
      kind.points += 1;
      kinds.set(key, kind);
    }
  }
  let smallest = Number.POSITIVE_INFINITY;
  for (const kind of kinds.values()) {
    if (!kind.placed) continue;
    let points = 0;
    for (const other of kinds.values()) if (kind.agree.every((v, i) => !v || other.agree[i])) points += other.points;
    smallest = Math.min(smallest, points * step * step);
  }
  return smallest;
}

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Someone asks about random zones while the phone moves between places and its owner
// sometimes declines. Only questions that pass the limit are answered.
function interrogate(seed: number, limit: number): { told: Told[]; answered: number; refused: number } {
  const next = random(seed);
  const zones = Array.from({ length: 14 }, () => at((next() - 0.5) * 900, (next() - 0.5) * 900, 100 + Math.round(next() * 250)));
  const places = Array.from({ length: 3 }, () => ({ x: (next() - 0.5) * 700, y: (next() - 0.5) * 700 }));
  const told: Told[] = [];
  let [here, answered, refused] = [places[0], 0, 0];
  for (let i = 0; i < 60; i += 1) {
    if (next() < 0.15) here = places[Math.floor(next() * places.length)];
    const zone = zones[Math.floor(next() * zones.length)];
    if (narrowestAfter(zone, told) < limit) {
      refused += 1;
      continue;
    }
    const inside = Math.hypot(here.x - (zone.lon - SITE.lon) / EAST, here.y - (zone.lat - SITE.lat) / NORTH) <= zone.radiusMetres;
    const answer = inside && next() > 0.1;
    let entry = told.find((t) => t.zone === zone);
    if (!entry) told.push((entry = { zone, yes: false, no: false }));
    if (answer) entry.yes = true;
    else entry.no = true;
    answered += 1;
  }
  return { told, answered, refused };
}

test("whichever answers are put together, a phone is never placed in less than the limit", () => {
  const limit = disc(100) * 0.99;
  let [answered, refused] = [0, 0];
  for (let seed = 1; seed <= 12; seed += 1) {
    const run = interrogate(seed, limit);
    [answered, refused] = [answered + run.answered, refused + run.refused];
    const counted = smallestByCounting(run.told, 6, 850);
    assert.ok(counted >= limit * 0.95, `seed ${seed}: placed in ${counted} m²`);
    if (Number.isFinite(counted)) {
      const measured = closestPlacing(run.told);
      assert.ok(Math.abs(measured - counted) < counted * 0.06, `seed ${seed}: measured ${measured.toFixed(0)}, counted ${counted}`);
    }
  }
  assert.ok(answered > 100 && refused > 100, `${answered} answered, ${refused} refused: the test means something only with plenty of both`);
});

test("without the limit, the same questions place it far closer", () => {
  const counted = [1, 2, 3, 4, 5, 6].map((seed) => smallestByCounting(interrogate(seed, 0).told, 6, 850));
  assert.ok(Math.min(...counted) < disc(100) / 10, `the closest was ${Math.min(...counted)} m²`);
});
