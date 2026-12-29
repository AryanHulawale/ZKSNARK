// Zones from files: what maps and lists have, made into areas that the rules allow.

import { test } from "node:test";
import assert from "node:assert/strict";
import { areaOf, isInside, encodePoint, offsetMetres, zoneFor, type Corner, type Shape } from "../packages/core/src/geo.ts";
import { DEFAULT_POLICY, registryProblem, snapToGrid, type Policy, type RegisteredZone } from "../packages/core/src/registry.ts";
import { zonesFromFile, zonesToCsv, zonesToGeoJson, type FoundZone } from "../packages/core/src/zoneFiles.ts";

const AT = { lat: 18.9387, lon: 72.8353 }; // not on a crossing of the grid
const problem = (area: Shape, policy: Policy = DEFAULT_POLICY) =>
  registryProblem({ version: 1, issuedAt: 0, policy, zones: [{ zoneId: "zone", name: "Zone", ...area }], verifiers: [] });
const inside = (c: Corner, area: Shape) => isInside(encodePoint(c.lat, c.lon), zoneFor(area));

// So many metres east and north of a place.
const away = (from: Corner, east: number, north: number): Corner => {
  const degree = offsetMetres(from, { lat: from.lat + 1, lon: from.lon + 1 });
  return { lat: from.lat + north / degree.y, lon: from.lon + east / degree.x };
};
const ring = (points: Corner[]) => [...points, points[0]].map(({ lat, lon }) => [lon, lat]);
const feature = (name: string | undefined, geometry: object, properties = {}) => ({ type: "Feature", properties: { ...(name && { name }), ...properties }, geometry });
const collection = (...features: object[]) => JSON.stringify({ type: "FeatureCollection", features });
const only = (text: string, policy = DEFAULT_POLICY): FoundZone => {
  const { zones, problems } = zonesFromFile(text, policy);
  assert.deepEqual(problems, []);
  assert.equal(zones.length, 1);
  return zones[0];
};

test("a place in a list becomes a circle that the rules allow, around all of what was meant", () => {
  const { zones, problems } = zonesFromFile(`Name,Latitude,Longitude,Radius (m)\r\nDepot,${AT.lat},${AT.lon},250\r\nGate,18.94,72.835,\r\n`, DEFAULT_POLICY);
  assert.deepEqual(problems, []);
  assert.deepEqual(zones.map((z) => z.name), ["Depot", "Gate"]);
  const [depot, gate] = zones.map((z) => z.area);
  assert.equal(problem(depot), undefined);
  for (let turn = 0; turn < 360; turn += 10) {
    const [e, n] = [249 * Math.cos((turn * Math.PI) / 180), 249 * Math.sin((turn * Math.PI) / 180)];
    assert.ok(inside(away(AT, e, n), depot), "somebody at the edge of the depot is still in its zone");
  }
  assert.deepEqual(gate, { lat: 18.94, lon: 72.835, radiusMetres: 100 }, "without a radius, and on a crossing: the smallest zone allowed, just there");
  assert.equal(zones[1].grew, 1);
  assert.ok(zones[0].grew > 1.2 && zones[0].grew < 2, String(zones[0].grew));
});

test("a building's outline becomes the smallest shape on the grid around it", () => {
  const corners = [away(AT, -30, -20), away(AT, 30, -20), away(AT, 30, 20), away(AT, -30, 20)];
  const { name, area, grew } = only(collection(feature("Clinic", { type: "Polygon", coordinates: [ring(corners)] })));
  assert.equal(name, "Clinic");
  assert.equal(problem(area), undefined);
  for (const c of corners) assert.ok(inside(c, area));
  assert.ok(areaOf(area) < 2.2 * Math.PI * 100 ** 2, `${Math.round(areaOf(area))} m², where the rules want ${Math.round(Math.PI * 100 ** 2)}`);
  assert.ok(grew > 10, "and it says that it is far more than the building");
});

test("a shape that is on the grid already, with eight corners or fewer, stays exactly as it is", () => {
  const corners = [
    { lat: 18.93, lon: 72.83 },
    { lat: 18.931, lon: 72.837 },
    { lat: 18.938, lon: 72.836 },
    { lat: 18.936, lon: 72.828 },
  ];
  const { area, grew, filled } = only(JSON.stringify(feature("Yard", { type: "Polygon", coordinates: [ring(corners)] })));
  assert.deepEqual(new Set(area.corners!.map((c) => `${c.lat} ${c.lon}`)), new Set(corners.map((c) => `${c.lat} ${c.lon}`)));
  assert.deepEqual([grew, filled], [1, false]);
});

test("a shape with many corners is made simpler, and still holds all of it", () => {
  for (const metres of [400, 3000, 40_000, 300_000]) {
    const round = Array.from({ length: 60 }, (_, i) => away(AT, metres * Math.cos((i * Math.PI) / 30), 0.6 * metres * Math.sin((i * Math.PI) / 30)));
    const { area, grew } = only(collection(feature("Round", { type: "Polygon", coordinates: [ring(round)] })));
    assert.equal(problem(area), undefined);
    assert.ok(area.corners!.length <= 8);
    for (const c of round) assert.ok(inside(c, area), `${metres} m`);
    // Eight straight edges around a round shape add 5.5% at the least; the grid adds the rest.
    assert.ok(grew < 1.08 + 250 / metres, `${metres} m: ${grew.toFixed(3)} times as large`);
  }
});

test("dents and holes are filled in, and it says so", () => {
  const dented = [away(AT, 0, 0), away(AT, 600, 0), away(AT, 600, 600), away(AT, 300, 150), away(AT, 0, 600)];
  assert.equal(only(collection(feature("Dented", { type: "Polygon", coordinates: [ring(dented)] }))).filled, true);
  const square = [away(AT, 0, 0), away(AT, 900, 0), away(AT, 900, 900), away(AT, 0, 900)];
  const hole = [away(AT, 300, 300), away(AT, 600, 300), away(AT, 600, 600), away(AT, 300, 600)];
  assert.equal(only(collection(feature("Hole", { type: "Polygon", coordinates: [ring(square), ring(hole)] }))).filled, true);
  assert.equal(only(collection(feature("Plain", { type: "Polygon", coordinates: [ring(square)] }))).filled, false);
});

test("several places in one feature, a bare geometry and points with a radius are all read", () => {
  const square = (east: number) => [ring([away(AT, east, 0), away(AT, east + 400, 0), away(AT, east + 400, 400), away(AT, east, 400)])];
  const many = zonesFromFile(collection(feature("Farm", { type: "MultiPolygon", coordinates: [square(0), square(3000)] })), DEFAULT_POLICY);
  assert.deepEqual(many.zones.map((z) => z.name), ["Farm", "Farm 2"]);
  const both = feature(undefined, { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [72.835, 18.94] }, { type: "Polygon", coordinates: square(0) }] });
  assert.deepEqual(zonesFromFile(JSON.stringify(both), DEFAULT_POLICY).zones.map((z) => z.name), ["Zone 1", "Zone 1 2"]);
  assert.deepEqual(only(JSON.stringify({ type: "Point", coordinates: [72.835, 18.94, 12.5] })).area, { lat: 18.94, lon: 72.835, radiusMetres: 100 });
  const wide = collection(feature("Yard", { type: "Point", coordinates: [72.835, 18.94] }, { radius: 700 }), feature("Bay", { type: "Point", coordinates: [72.835, 18.95] }, { radius: "300" }));
  assert.deepEqual(zonesFromFile(wide, DEFAULT_POLICY).zones.map((z) => z.area.radiusMetres), [700, 300]);
});

test("what can't become a zone is named, with where it is in the file, and the rest is still read", () => {
  const list = zonesFromFile("name,lat,lon,radius\nA,18.94,72.835,120\nB,95,72,100\nC,x,72,100\nD,18.94,72.9,90000\n,18.95,72.835,\nF,18.96,72.835,-4\n", DEFAULT_POLICY);
  assert.deepEqual(list.zones.map((z) => z.name), ["A", "Zone 5"]);
  assert.deepEqual(list.problems.map((p) => p.split(":")[0]), ["Line 3", "Line 4", "Line 5", "Line 7"]);
  assert.match(list.problems[2], /50 km/);

  const shapes = zonesFromFile(collection(
    feature("Path", { type: "LineString", coordinates: [[72, 18], [73, 18]] }),
    feature("Swapped", { type: "Polygon", coordinates: [[[18, 172], [19, 172], [19, 173], [18, 172]]] }),
    feature("Flat", { type: "Polygon", coordinates: [[[72, 18], [72, 18], [72, 18]]] }),
    { type: "Feature", properties: { name: "Empty" }, geometry: null },
    feature("Fine", { type: "Point", coordinates: [72.835, 18.94] }),
  ), DEFAULT_POLICY);
  assert.deepEqual(shapes.zones.map((z) => z.name), ["Fine"]);
  assert.deepEqual(shapes.problems.map((p) => p.split(":")[0]), ["Path", "Swapped", "Flat", "Empty"]);
  assert.match(shapes.problems[1], /longitude first/);

  for (const wrong of ["", "   ", "hello", "{", "[1,2]", '{"type":"Topology"}', "a,b\n1,2", "null"]) {
    const { zones, problems } = zonesFromFile(wrong, DEFAULT_POLICY);
    assert.deepEqual([zones.length, problems.length], [0, 1], JSON.stringify(wrong));
  }
});

test("a file never makes a name the registry refuses", () => {
  const { zones } = zonesFromFile(collection(feature(`  Tab\tand\nline ${"x".repeat(200)}`, { type: "Point", coordinates: [72.835, 18.94] }), feature("   ", { type: "Point", coordinates: [72.835, 18.95] })), DEFAULT_POLICY);
  assert.ok(zones[0].name.startsWith("Tab and line x") && zones[0].name.length === 80);
  assert.equal(zones[1].name, "Zone 2");
});

test("with a coarse grid and a large smallest zone, everything still fits the rules and holds the place", () => {
  for (const policy of [{ ...DEFAULT_POLICY, gridStep: 10_000, minRadiusMetres: 2000 }, { ...DEFAULT_POLICY, gridStep: 500, minRadiusMetres: 50, narrowestMetres: 50 }, { ...DEFAULT_POLICY, gridStep: 10_000 }]) {
    for (const from of [AT, { lat: 64.13, lon: -21.9 }, { lat: -33.86, lon: 151.2 }, { lat: 0.0004, lon: -0.0003 }]) {
      const corners = [away(from, 0, 0), away(from, 700, 100), away(from, 650, 480), away(from, 200, 900), away(from, -100, 400)];
      const shape = only(collection(feature("P", { type: "Polygon", coordinates: [ring(corners)] })), policy).area;
      const circle = only(`name,lat,lon,radius\nP,${from.lat},${from.lon},130`, policy).area;
      assert.deepEqual([problem(shape, policy), problem(circle, policy)], [undefined, undefined]);
      for (const c of corners) assert.ok(inside(c, shape));
      assert.ok(inside(away(from, 0, 129), circle) && inside(away(from, -129, 0), circle));
    }
  }
});

test("zones written to a file come back the same", () => {
  const zones: RegisteredZone[] = [
    { zoneId: "gate", name: 'Gate "A", north', lat: 18.94, lon: 72.835, radiusMetres: 150 },
    { zoneId: "yard", name: "Yard", ...only(collection(feature("Yard", { type: "Polygon", coordinates: [ring([away(AT, 0, 0), away(AT, 900, 90), away(AT, 500, 800)])] }))).area },
    { zoneId: "west", name: "-West", ...snapToGrid(40.7128, -74.006, 1000), radiusMetres: 400 },
  ];
  const plain = ({ name, zoneId: _, ...area }: RegisteredZone) => ({ name, area });
  const read = (text: string) => zonesFromFile(text, DEFAULT_POLICY).zones.map(({ name, area }) => ({ name, area }));
  assert.deepEqual(read(zonesToGeoJson(zones)), zones.map(plain));
  assert.deepEqual(read(zonesToCsv(zones.filter((z) => !z.corners))), zones.filter((z) => !z.corners).map(plain));
});
