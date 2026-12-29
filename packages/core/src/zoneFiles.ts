// Zones from files and to them: GeoJSON, which map programs draw and save, and lists as CSV.
//
// What a file draws rarely fits the rules as it is. Zones sit on the grid, have eight
// corners at most and a smallest size, so that nobody can be placed by nudging one. So each
// place becomes a small area that the rules allow *around all of it*: somebody who is there
// must be able to prove it, even if somebody just outside then can too. `grew` tells the
// admin how much larger that made it.

import { csvText, readTable } from "./csv.ts";
import { areaOf, MAX_CORNERS, offsetMetres, outline, reachOn, shapeWith, turn, type Circle, type Corner, type Shape, type Spot } from "./geo.ts";
import { registryProblem, snapToGrid, type Policy, type RegisteredZone } from "./registry.ts";

export type FoundZone = {
  name: string;
  area: Shape; // what it becomes
  grew: number; // how many times as large that is as what the file has
  filled: boolean; // the file's shape has dents or holes, which a zone can't have
};
export type Found = { zones: FoundZone[]; problems: string[] }; // each problem names the place it is about

// A place as the file has it: a circle, or an outline with its size in square metres.
type Place = { name: string; where: string } & ({ circle: Circle } | { corners: Corner[]; size: number; filled: boolean });

export function zonesFromFile(text: string, policy: Policy): Found {
  const found: Found = { zones: [], problems: [] };
  for (const place of /^\s*\{/.test(text) ? placesInGeoJson(text, policy) : placesInList(text, policy)) {
    if (typeof place === "string") {
      found.problems.push(place);
      continue;
    }
    try {
      found.zones.push(fitted(place, policy));
    } catch (error) {
      found.problems.push(`${place.where}: ${(error as Error).message}`);
    }
  }
  if (found.zones.length === 0 && found.problems.length === 0) found.problems.push("There are no places in it.");
  return found;
}

const times = (now: number, before: number) => Math.round((now / before) * 100) / 100;

function fitted(place: Place, policy: Policy): FoundZone {
  const { name } = place;
  if ("circle" in place) {
    const area = circleOnGrid(place.circle, policy);
    const problem = problemWith(area, name, policy);
    if (problem) throw new Error(problem);
    return { name, area, grew: times(areaOf(area), areaOf(place.circle)), filled: false };
  }
  const area = shapeOnGrid(place.corners, policy);
  if (!area) throw new Error("no zone that the rules allow fits around it.");
  return { name, area, grew: times(areaOf(area), place.size), filled: place.filled };
}

const problemWith = (area: Shape, name: string, policy: Policy) => registryProblem({ version: 1, issuedAt: 0, policy, zones: [{ zoneId: "zone", name, ...area }], verifiers: [] });

// ---------------- onto the grid ----------------

// The centre moves to the nearest crossing, and the circle grows by as much, to hold all of
// the one that was drawn.
function circleOnGrid(circle: Circle, policy: Policy): Circle {
  const centre = snapToGrid(circle.lat, circle.lon, policy.gridStep);
  const moved = offsetMetres(centre, circle);
  const reach = reachOn(centre, circle);
  const radius = Math.hypot(moved.x, moved.y) + Math.max(reach.x, reach.y);
  return { ...centre, radiusMetres: Math.max(policy.minRadiusMetres, Math.ceil(radius - 1e-6)) };
}

const EXTRA = 1; // cells: a little more room around the place sometimes gives a tidier, smaller shape

// The smallest shape found with its corners on crossings that holds all the corners given.
// More and more room is left around them until the rules find it large enough.
function shapeOnGrid(corners: Corner[], policy: Policy): Shape | undefined {
  const step = policy.gridStep / 1_000_000;
  const hull = outline(corners).map(({ lat, lon }): Spot => ({ x: lon / step, y: lat / step }));
  const crossing = ({ x, y }: Spot) => snapToGrid(y * step, x * step, policy.gridStep);
  let best: Shape | undefined;
  for (let room = 0; room < 400; room += Math.max(0.25, room * 0.05)) {
    const wider = room === 0 ? hull : outlineOf(hull.flatMap(({ x, y }) => [-room, room].flatMap((e) => [-room, room].map((n) => ({ x: x + e, y: y + n })))));
    for (const spots of [wider.flatMap(crossingsAround), drawnOut(simpler(wider), Math.SQRT1_2)]) {
      const shape = shapeFrom(spots.map(crossing));
      if (shape && (!best || areaOf(shape) < areaOf(best)) && !problemWith(shape, "It", policy)) best = shape;
    }
    if (best && room >= EXTRA) return best;
  }
  return best;
}

function shapeFrom(corners: Corner[]): Shape | undefined {
  try {
    return shapeWith(corners);
  } catch {
    return undefined; // more than eight corners, or all in a line
  }
}

// The crossings at the corners of the grid cell a spot is in; on a line between two cells,
// or on a crossing, only the ones it is between.
function crossingsAround({ x, y }: Spot): Spot[] {
  const both = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? [Math.round(v)] : [Math.floor(v), Math.ceil(v)]);
  return both(x).flatMap((e) => both(y).map((n) => ({ x: e, y: n })));
}

const SCALE = 1000; // keeps fractions of a cell through outline(), which counts in millionths
const outlineOf = (spots: Spot[]): Spot[] => outline(spots.map(({ x, y }) => ({ lat: y / SCALE, lon: x / SCALE }))).map(({ lat, lon }) => ({ x: lon * SCALE, y: lat * SCALE }));

// An outline with eight corners at most around all of the one given. One edge after another
// is taken away, and the two beside it drawn on until they meet: always the edge that adds
// the least.
function simpler(spots: Spot[]): Spot[] {
  while (spots.length > MAX_CORNERS) {
    const n = spots.length;
    let least = { edge: -1, at: { x: 0, y: 0 }, adds: Infinity };
    for (let edge = 0; edge < n; edge += 1) {
      const [before, from, to, after] = [n - 1, 0, 1, 2].map((k) => spots[(edge + k) % n]);
      const at = meeting(before, from, after, to);
      const adds = at ? turn(from, at, to) : Infinity;
      if (at && adds < least.adds) least = { edge, at, adds };
    }
    if (least.edge < 0) return spots;
    const next = (least.edge + 1) % n;
    spots = spots.flatMap((s, i) => (i === least.edge ? [least.at] : i === next ? [] : [s]));
  }
  return spots;
}

// Where the line from a through b, drawn on, meets the one from c through d.
function meeting(a: Spot, b: Spot, c: Spot, d: Spot): Spot | undefined {
  const [one, two] = [{ x: b.x - a.x, y: b.y - a.y }, { x: d.x - c.x, y: d.y - c.y }];
  const across = one.x * two.y - one.y * two.x;
  if (across >= 0) return undefined; // they lead away from each other
  const along = ((c.x - b.x) * two.y - (c.y - b.y) * two.x) / across;
  return { x: b.x + along * one.x, y: b.y + along * one.y };
}

// The same outline with every edge moved outwards. Going to the nearest crossing takes a
// corner √½ of a cell at the most, so after moving by that nothing is cut off.
function drawnOut(spots: Spot[], by: number): Spot[] {
  const outward = spots.map((p, i) => {
    const q = spots[(i + 1) % spots.length];
    const far = Math.hypot(q.x - p.x, q.y - p.y);
    return { x: (q.y - p.y) / far, y: (p.x - q.x) / far };
  });
  return spots.map((p, i) => {
    const [a, b] = [outward[(i + spots.length - 1) % spots.length], outward[i]];
    const far = by / (1 + a.x * b.x + a.y * b.y);
    return { x: p.x + far * (a.x + b.x), y: p.y + far * (a.y + b.y) };
  });
}

// ---------------- what the files say ----------------
//
// Each place in turn, or in words why there is none.

const nameFrom = (value: unknown, otherwise: string): string => {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 80).replace(/[\ud800-\udbff]$/, "").trim() || otherwise;
};

const LIST = {
  name: ["name", "zone", "place", "site", "title", "location", "address"],
  lat: ["lat", "latitude", "y"],
  lon: ["lon", "lng", "long", "longitude", "x"],
  radius: ["radius", "radius m", "radius metres", "radius meters", "radius in metres", "radius in meters"],
};

function placesInList(text: string, policy: Policy): (Place | string)[] {
  const { rows, missing } = readTable(text, LIST);
  if (missing.includes("lat") || missing.includes("lon")) {
    return [text.trim() === "" ? "There's nothing in it." : "It is neither GeoJSON nor a list whose first line names a latitude and a longitude column."];
  }
  return rows.map((row, i) => {
    const where = `Line ${row.line}`;
    // No latitude or longitude has thousands, so a comma in one is a decimal point.
    const [lat, lon] = [row.lat, row.lon].map((v) => (v === "" ? NaN : Number(v.replace(",", "."))));
    const radius = row.radius === "" ? policy.minRadiusMetres : /^\d+(\.\d+)?$/.test(row.radius) ? Number(row.radius) : 0;
    if (!(Math.abs(lat) <= 90)) return `${where}: the latitude must be a number from -90 to 90, not "${row.lat}".`;
    if (!(Math.abs(lon) <= 180)) return `${where}: the longitude must be a number from -180 to 180, not "${row.lon}".`;
    if (!(radius > 0)) return `${where}: the radius must be a number of metres, such as 120, not "${row.radius}".`;
    return { name: nameFrom(row.name, `Zone ${i + 1}`), where, circle: { lat, lon, radiusMetres: radius } };
  });
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function placesInGeoJson(text: string, policy: Policy): (Place | string)[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return ["It isn't GeoJSON: something in it is cut off or misspelt."];
  }
  const root = json as Json;
  const features = root.type === "FeatureCollection" && Array.isArray(root.features) ? root.features : [root];
  return features.flatMap((feature: unknown, i): (Place | string)[] => {
    const { properties, geometry, id } = isObject(feature) && feature.type === "Feature" ? feature : ({ geometry: feature } as Json);
    const about = isObject(properties) ? properties : {};
    const named = Object.entries(about).find(([key, value]) => /^(name|title|label)$/i.test(key) && nameFrom(value, "") !== "");
    const name = nameFrom(named?.[1] ?? id, `Zone ${i + 1}`);
    const radius = Number(Object.entries(about).find(([key]) => /^radius(_?m|_?met(re|er)s)?$/i.test(key))?.[1] ?? policy.minRadiusMetres);
    try {
      return drawnBy(geometry).map((drawn, n) => {
        const part = n === 0 ? name : `${name.slice(0, 75)} ${n + 1}`;
        if ("point" in drawn && !(radius > 0)) throw new Error("its radius must be a number of metres.");
        return { name: part, where: part, ...("point" in drawn ? { circle: { ...drawn.point, radiusMetres: radius } } : drawn) };
      });
    } catch (error) {
      return [`${name}: ${(error as Error).message}`];
    }
  });
}

type Drawn = { point: Corner } | { corners: Corner[]; size: number; filled: boolean };

function drawnBy(geometry: unknown): Drawn[] {
  if (!isObject(geometry)) throw new Error("nothing is drawn for it.");
  const { type, coordinates, geometries } = geometry;
  if (type === "Point") return [{ point: positionFrom(coordinates) }];
  if (type === "MultiPoint") return listFrom(coordinates).map((c) => ({ point: positionFrom(c) }));
  if (type === "Polygon") return [outlineFrom(coordinates)];
  if (type === "MultiPolygon") return listFrom(coordinates).map(outlineFrom);
  if (type === "GeometryCollection") return listFrom(geometries).flatMap(drawnBy);
  if (type === "LineString" || type === "MultiLineString") throw new Error("it is a line, which has no inside. Draw it as an area.");
  throw new Error("it isn't an area or a point in GeoJSON.");
}

function listFrom(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("its coordinates aren't written the way GeoJSON has them.");
  return value;
}

function positionFrom(value: unknown): Corner {
  const [lon, lat] = listFrom(value);
  if (typeof lon !== "number" || typeof lat !== "number") throw new Error("its coordinates aren't written the way GeoJSON has them.");
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new Error("it isn't on the map. GeoJSON has the longitude first, then the latitude.");
  return { lat, lon };
}

function outlineFrom(rings: unknown): Drawn {
  const [outer, ...holes] = listFrom(rings).map((ring) => listFrom(ring).map(positionFrom));
  const size = outer ? sizeOf(outer) : 0;
  const hull = outer && size > 0 ? outline(outer) : [];
  if (hull.length < 3) throw new Error("it has no inside.");
  const whole = sizeOf(hull);
  return { corners: hull, size: size - holes.reduce((sum, hole) => sum + sizeOf(hole), 0) || size, filled: holes.length > 0 || whole > size * 1.001 };
}

// In square metres, on a flat map around its first corner.
function sizeOf(ring: Corner[]): number {
  const spots = ring.map((c) => offsetMetres(ring[0], c));
  return Math.abs(spots.slice(2).reduce((sum, r, i) => sum + turn(spots[0], spots[i + 1], r), 0)) / 2;
}

// ---------------- writing them ----------------

export function zonesToGeoJson(zones: readonly RegisteredZone[]): string {
  const at = ({ lat, lon }: Corner) => [lon, lat];
  const features = zones.map(({ name, corners, radiusMetres, ...centre }) => ({
    type: "Feature",
    properties: corners ? { name } : { name, radius: radiusMetres },
    geometry: corners ? { type: "Polygon", coordinates: [[...corners, corners[0]].map(at)] } : { type: "Point", coordinates: at(centre) },
  }));
  return `${JSON.stringify({ type: "FeatureCollection", features }, null, 1)}\n`;
}

// Circles only: a list has no room for corners.
export function zonesToCsv(zones: readonly RegisteredZone[]): string {
  return csvText([["Name", "Latitude", "Longitude", "Radius (m)"], ...zones.filter((z) => !z.corners).map((z) => [z.name, z.lat, z.lon, z.radiusMetres])]);
}
