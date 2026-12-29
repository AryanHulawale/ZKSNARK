import { test } from "node:test";
import assert from "node:assert/strict";
import {
  areaOf,
  contains,
  distanceSquared,
  edgeOf,
  encodePoint,
  isInside,
  MAX_CORNERS,
  sameShape,
  shapeWith,
  typedSpot,
  widthOf,
  zoneFor,
  type Corner,
  type Shape,
} from "../packages/core/src/geo.ts";

// Gateway of India, Mumbai - a convenient real-world reference point.
const MUMBAI = { lat: 18.921984, lon: 72.834654 };

test("encodePoint turns degrees into offset micro-degrees", () => {
  assert.deepEqual(encodePoint(19.076, 72.8777), { lat: 109_076_000n, lon: 252_877_700n });
});

test("encodePoint keeps the extreme valid coordinates non-negative", () => {
  assert.deepEqual(encodePoint(-90, -180), { lat: 0n, lon: 0n });
  assert.deepEqual(encodePoint(90, 180), { lat: 180_000_000n, lon: 360_000_000n });
});

test("encodePoint rejects coordinates outside the globe", () => {
  assert.throws(() => encodePoint(90.5, 0), /latitude/);
  assert.throws(() => encodePoint(0, -181), /longitude/);
  assert.throws(() => encodePoint(Number.NaN, 0), /latitude/);
});

test("zoneFor scales the radius to micrometres and picks local metres-per-micro-degree factors", () => {
  const zone = zoneFor({ ...MUMBAI, radiusMetres: 200 });
  assert.equal(zone.r, 200_000_000n);
  // ~110.7 km per degree of latitude and ~105.3 km per degree of longitude near 19 N
  assert.ok(zone.kLat > 110_600n && zone.kLat < 110_800n, `kLat ${zone.kLat}`);
  assert.ok(zone.kLon > 105_200n && zone.kLon < 105_400n, `kLon ${zone.kLon}`);
});

test("distanceSquared is about 50 m squared for a point 50 m north", () => {
  const zone = zoneFor({ ...MUMBAI, radiusMetres: 200 });
  const north50 = encodePoint(MUMBAI.lat + 50 / 110_700, MUMBAI.lon);
  const metres = Math.sqrt(Number(distanceSquared(north50, zone))) / 1e6;
  assert.ok(Math.abs(metres - 50) < 0.5, `got ${metres} m`);
});

test("isInside is true within the radius and false beyond it", () => {
  const zone = zoneFor({ ...MUMBAI, radiusMetres: 100 });
  const east60 = encodePoint(MUMBAI.lat, MUMBAI.lon + 60 / 105_300);
  const east140 = encodePoint(MUMBAI.lat, MUMBAI.lon + 140 / 105_300);
  assert.equal(isInside(east60, zone), true);
  assert.equal(isInside(east140, zone), false);
});

test("one circle contains another only when all of it fits inside", () => {
  const outer = { ...MUMBAI, radiusMetres: 300 };
  const at = (north: number, radiusMetres: number) => ({ lat: MUMBAI.lat + north / 110_700, lon: MUMBAI.lon, radiusMetres });
  assert.equal(contains(outer, at(0, 300)), true, "itself");
  assert.equal(contains(outer, at(150, 100)), true);
  assert.equal(contains(outer, at(195, 100)), true, "just inside the edge");
  assert.equal(contains(outer, at(202, 100)), false, "two metres over the edge");
  assert.equal(contains(outer, at(210, 100)), false, "over the edge");
  assert.equal(contains(outer, at(1000, 100)), false, "far away");
  assert.equal(contains(at(0, 100), outer), false, "the other way round");
});

test("two areas are the same when the circuit would see the same centre and radius", () => {
  const a = { ...MUMBAI, radiusMetres: 100 };
  assert.equal(sameShape(a, { ...a, lat: a.lat + 1e-8 }), true); // below a micro-degree
  assert.equal(sameShape(a, { ...a, lat: a.lat + 1e-6 }), false);
  assert.equal(sameShape(a, { ...a, lon: a.lon - 1e-6 }), false);
  assert.equal(sameShape(a, { ...a, radiusMetres: 101 }), false);
});

test("a spot typed by hand: a blank field keeps the present value, and a bad one says what's wrong", () => {
  assert.deepEqual(typedSpot("18.931984", "", MUMBAI), { lat: 18.931984, lon: MUMBAI.lon });
  assert.deepEqual(typedSpot("  ", "72.9", MUMBAI), { lat: MUMBAI.lat, lon: 72.9 });
  assert.deepEqual(typedSpot(" -90 ", "180", MUMBAI), { lat: -90, lon: 180 }, "the ends of the range count");
  assert.equal(typedSpot("", " ", MUMBAI), "Type a latitude, a longitude or both.");
  for (const bad of ["north", "18,93", "90.5", "-91", "Infinity"]) {
    assert.equal(typedSpot(bad, "72.9", MUMBAI), "The latitude must be a number from -90 to 90.", bad);
  }
  for (const bad of ["east", "180.5", "-181"]) {
    assert.equal(typedSpot("", bad, MUMBAI), "The longitude must be a number from -180 to 180.", bad);
  }
});

// ---------------- shapes with corners ----------------

// A spot this many metres north and east of the Gateway.
const spot = (north: number, east: number): Corner => ({ lat: MUMBAI.lat + north / 110_700, lon: MUMBAI.lon + east / 105_300 });
const at = ({ lat, lon }: Corner) => encodePoint(lat, lon);
// A campus 400 m wide and 300 m deep, with its north-east corner cut off.
const CAMPUS = shapeWith([spot(0, 0), spot(0, 400), spot(150, 400), spot(300, 250), spot(300, 0)]);

test("a shape's corners go round once, whatever order they were given in", () => {
  const { corners } = CAMPUS;
  assert.equal(corners!.length, 5);
  assert.deepEqual(shapeWith([corners![3], corners![0], corners![4], corners![2], corners![1]]), CAMPUS);
  for (let i = 0; i < 5; i += 1) {
    const [p, q, r] = [corners![i], corners![(i + 1) % 5], corners![(i + 2) % 5]];
    const turn = (q.lon - p.lon) * (r.lat - q.lat) - (q.lat - p.lat) * (r.lon - q.lon);
    assert.ok(turn > 0, `corner ${i + 1} turns left`);
  }
});

test("a shape has no dents: a corner inside the others, or on a line between two, is left out", () => {
  const { corners } = CAMPUS;
  assert.deepEqual(shapeWith([...corners!, spot(100, 100), spot(0, 200)]).corners!.length, 5);
  assert.deepEqual(shapeWith([...corners!, spot(100, 100)]), CAMPUS);
  assert.deepEqual(shapeWith([...corners!, corners![2]]), CAMPUS, "the same corner twice");
});

test("a shape's circle goes around it", () => {
  const circle = { lat: CAMPUS.lat, lon: CAMPUS.lon, radiusMetres: CAMPUS.radiusMetres };
  assert.ok(Number.isInteger(CAMPUS.radiusMetres));
  assert.ok(CAMPUS.radiusMetres >= 250 && CAMPUS.radiusMetres <= 252, `radius ${CAMPUS.radiusMetres}`);
  for (const c of CAMPUS.corners!) assert.equal(isInside(at(c), zoneFor(circle)), true);
  assert.equal(contains(circle, CAMPUS), true);
});

test("fewer than three corners, or corners in a line, make no shape", () => {
  assert.throws(() => shapeWith([spot(0, 0), spot(0, 400)]), /corners/);
  assert.throws(() => shapeWith([spot(0, 0), spot(0, 200), spot(0, 400)]), /corners/);
  assert.throws(() => shapeWith(Array.from({ length: 12 }, (_, i) => spot(300 * Math.sin(i / 2), 300 * Math.cos(i / 2)))), new RegExp(`${MAX_CORNERS} corners`));
});

test("a point is inside a shape only on the inner side of every edge", () => {
  const zone = zoneFor(CAMPUS);
  assert.equal(zone.a.length, MAX_CORNERS);
  for (const [north, east, inside] of [
    [150, 200, true],
    [2, 2, true],
    [298, 2, true],
    [298, 240, true],
    [-2, 200, false], // south of it, though inside its circle
    [150, -2, false],
    [302, 100, false],
    [240, 340, false], // where the corner is cut off
    [215, 325, true], // just inside the cut
    [5000, 5000, false],
    [-1_000_000, 0, false], // a thousand kilometres away
  ] as const) {
    assert.equal(isInside(at(spot(north, east)), zone), inside, `${north} m north, ${east} m east`);
  }
});

// About the size of Maharashtra: 850 km across.
const STATE = shapeWith([[20.2, 72.7], [21.6, 74.5], [21.5, 79], [20.6, 80.9], [19, 80.3], [15.7, 74], [15.7, 73.6], [18, 72.8]].map(([lat, lon]) => ({ lat, lon })));

test("a zone may be as large as a state, and its edges are still sharp", () => {
  const zone = zoneFor(STATE);
  assert.ok(STATE.radiusMetres > 400_000 && zone.r < 1n << 40n);
  for (const edge of [...zone.a, ...zone.b]) assert.ok(edge >= 0n && edge < 1n << 22n, "what the circuit has room for");
  for (const c of zone.c) assert.ok(c >= 0n && c < 1n << 70n);
  const corners = STATE.corners!;
  for (const [i, p] of corners.entries()) {
    const q = corners[(i + 1) % corners.length];
    const [north, east] = [(q.lat - p.lat) * 110_700, (q.lon - p.lon) * 105_300];
    const long = Math.hypot(north, east);
    for (const share of [0.02, 0.5, 0.98]) {
      for (const metres of [2, -2]) { // into the shape, and out of it
        const by = { lat: ((east / long) * metres) / 110_700, lon: ((-north / long) * metres) / 105_300 };
        const beside = { lat: p.lat + share * (q.lat - p.lat) + by.lat, lon: p.lon + share * (q.lon - p.lon) + by.lon };
        assert.equal(isInside(at(beside), zone), metres > 0, `edge ${i}, ${share}, ${metres} m`);
      }
    }
    assert.ok(distanceSquared(at(p), zone) <= zone.r * zone.r, `corner ${i} is in its circle`);
  }
});

test("a circle inside a larger area is measured by the circuit's map for that circle", () => {
  // Points on the edge of the inner circle, as the circuit sees it.
  const around = (z: { lat: number; lon: number; radiusMetres: number }) => {
    const { kLat, kLon } = zoneFor(z);
    return Array.from({ length: 360 }, (_, i) => {
      const turn = (i * Math.PI) / 180;
      return at({ lat: z.lat + (z.radiusMetres * Math.sin(turn)) / Number(kLat), lon: z.lon + (z.radiusMetres * Math.cos(turn)) / Number(kLon) });
    });
  };
  const everyPoint = (outer: Shape, z: Parameters<typeof around>[0]) => around(z).every((p) => isInside(p, zoneFor(outer)));
  const CITY = { lat: 21, lon: 78, radiusMetres: 50_000 };
  for (const [outer, radiusMetres] of [[STATE, 50_000], [CITY, 20_000]] as const) {
    for (let turn = 0; turn < 2 * Math.PI; turn += 0.3) {
      const out = (metres: number) => ({ lat: outer.lat + (metres * Math.sin(turn)) / 110_700, lon: outer.lon + (metres * Math.cos(turn)) / 104_000, radiusMetres });
      let [inside, outside] = [0, 2 * outer.radiusMetres]; // how far it can move this way before some of it is out
      while (outside - inside > 1) {
        const middle = (inside + outside) / 2;
        if (everyPoint(outer, out(middle))) inside = middle;
        else outside = middle;
      }
      assert.deepEqual([contains(outer, out(inside - 40)), contains(outer, out(outside + 40))], [true, false], `${inside} m towards ${turn}`);
    }
  }
});

test("drawn on a map, an area's edge runs where the circuit has it", () => {
  const CITY = { ...MUMBAI, radiusMetres: 50_000 };
  for (const area of [CITY, STATE, CAMPUS, { ...MUMBAI, radiusMetres: 100 }]) {
    const edge = edgeOf(area);
    const zone = zoneFor(area);
    // A little towards the middle is inside, and a little away from it isn't.
    const moved = (c: Corner, by: number) => at({ lat: area.lat + (c.lat - area.lat) * by, lon: area.lon + (c.lon - area.lon) * by });
    const nudge = Math.max(2, area.radiusMetres * 1e-5) / area.radiusMetres;
    for (const c of edge) assert.deepEqual([isInside(moved(c, 1 - 4 * nudge), zone), isInside(moved(c, 1 + 4 * nudge), zone)], [true, false], JSON.stringify(c));
    for (const [i, c] of edge.entries()) {
      const next = edge[(i + 1) % edge.length];
      const step = Math.hypot((next.lat - c.lat) * 110_700, (next.lon - c.lon) * 105_300);
      assert.ok(step < 25_000 || step < area.radiusMetres / 10, `${step} m between two points`);
    }
  }
  assert.deepEqual(edgeOf(CAMPUS), CAMPUS.corners, "a small shape needs no points but its corners");
});

test("a circle has edges that let everything through", () => {
  const { a, b, c } = zoneFor({ ...MUMBAI, radiusMetres: 100 });
  assert.deepEqual([...new Set(a)], [1n << 21n]);
  assert.deepEqual([...new Set(b)], [1n << 21n]);
  assert.deepEqual([...new Set(c)], [1n << 68n]);
});

test("one area contains another only when all of it fits inside, whatever their shapes", () => {
  const disc = (north: number, east: number, radiusMetres: number) => ({ ...spot(north, east), radiusMetres });
  assert.equal(contains(CAMPUS, CAMPUS), true, "itself");
  assert.equal(contains(CAMPUS, disc(150, 150, 140)), true);
  assert.equal(contains(CAMPUS, disc(150, 150, 155)), false, "over the south edge");
  assert.equal(contains(CAMPUS, disc(200, 300, 60)), false, "over the cut corner");
  const quad = shapeWith([spot(10, 10), spot(10, 200), spot(200, 200), spot(200, 10)]);
  assert.equal(contains(CAMPUS, quad), true);
  assert.equal(contains(quad, CAMPUS), false);
  assert.equal(contains(CAMPUS, shapeWith([spot(10, 10), spot(10, 390), spot(290, 390)])), false, "one corner outside");
  assert.equal(contains(disc(150, 200, 260), CAMPUS), true, "a shape in a circle");
  assert.equal(contains(disc(150, 200, 230), CAMPUS), false);
});

test("two shapes are the same only with the same corners", () => {
  const moved = shapeWith([spot(0, 0), spot(0, 400), spot(150, 400), spot(300, 250.5), spot(300, 0)]);
  const { corners: _, ...circle } = CAMPUS;
  assert.equal(sameShape(CAMPUS, { ...CAMPUS }), true);
  assert.equal(sameShape(CAMPUS, moved), false);
  assert.equal(sameShape(CAMPUS, circle), false, "its circle is another area");
});

test("areas and widths are in metres", () => {
  const near = (got: number, want: number) => assert.ok(Math.abs(got / want - 1) < 0.01, `${got}, not ${want}`);
  near(areaOf({ ...MUMBAI, radiusMetres: 100 }), Math.PI * 100 ** 2);
  near(areaOf(CAMPUS), 400 * 300 - (150 * 150) / 2);
  near(widthOf({ ...MUMBAI, radiusMetres: 100 }), 200);
  near(widthOf(CAMPUS), 300);
  near(widthOf(shapeWith([spot(0, 0), spot(0, 1000), spot(20, 1000), spot(20, 0)])), 20);
});
