// Fixed-point geometry shared by the circuit and the apps.
//
// Coordinates become offset micro-degrees so they are never negative:
//   lat -> round(lat * 1e6) + 90e6   in [0, 180e6]  (< 2^29)
//   lon -> round(lon * 1e6) + 180e6  in [0, 360e6]  (< 2^29)
// One micro-degree is about 0.11 m, so encoding error is under 0.06 m.
//
// Distance uses a local flat-earth (equirectangular) projection around the zone
// centre: dy = dLat * kLat, dx = dLon * kLon, both in micrometres, where kLat and
// kLon are the metres-per-degree factors at the centre's latitude (numerically
// equal to micrometres per micro-degree). For zones up to a few km across the
// error is well under 1%; the circuit uses exactly the same arithmetic.
//
// An area is a circle, or a convex shape with 3 to 8 corners. A shape is its circle, the
// one around it, cut by a straight edge between each two corners: a point is inside if it
// is in the circle and on the inner side of every edge.

export type Point = { lat: bigint; lon: bigint };

export type Corner = { lat: number; lon: number }; // degrees

// A circle as people describe it: centre in degrees, radius in metres.
export type Circle = Corner & { radiusMetres: number };

// Any area that can be asked about. With corners, it is the convex shape they make, and the
// circle is the one around it: see shapeWith().
export type Shape = Circle & { corners?: Corner[] };

export const MAX_CORNERS = 8; // must match Geofence(10, 8) in circuits/geofence.circom

// An area as the circuit takes it. Edge i lets a point through if
//   (a[i] - EDGE_OFFSET) * dx + (b[i] - EDGE_OFFSET) * dy <= c[i] - LIMIT_OFFSET.
export type Zone = {
  cLat: bigint;
  cLon: bigint;
  kLat: bigint; // micrometres per micro-degree of latitude at the centre
  kLon: bigint; // micrometres per micro-degree of longitude at the centre
  r: bigint; // radius in micrometres
  a: bigint[]; // how far north each edge goes, in centimetres
  b: bigint[]; // how far west
  c: bigint[];
};

const EDGE_OFFSET = 1n << 21n; // keeps a and b from being negative
const LIMIT_OFFSET = 1n << 68n; // and c

const MICRO = 1_000_000;
const LAT_OFFSET = 90_000_000n;
const LON_OFFSET = 180_000_000n;

export function encodePoint(lat: number, lon: number): Point {
  if (!(lat >= -90 && lat <= 90)) throw new RangeError(`latitude out of range: ${lat}`);
  if (!(lon >= -180 && lon <= 180)) throw new RangeError(`longitude out of range: ${lon}`);
  return {
    lat: BigInt(Math.round(lat * MICRO)) + LAT_OFFSET,
    lon: BigInt(Math.round(lon * MICRO)) + LON_OFFSET,
  };
}

// WGS84 series expansions for the length of one degree at latitude phi.
function metresPerDegreeLat(phi: number): number {
  return 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi) - 0.0023 * Math.cos(6 * phi);
}

function metresPerDegreeLon(phi: number): number {
  return 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
}

export function zoneFor(area: Shape): Zone {
  const { lat, lon, radiusMetres, corners = [] } = area;
  if (!(radiusMetres > 0)) throw new RangeError(`radius must be positive: ${radiusMetres}`);
  if (corners.length > MAX_CORNERS) throw new RangeError(`a shape has at most ${MAX_CORNERS} corners, got ${corners.length}`);
  const centre = encodePoint(lat, lon);
  const phi = (lat * Math.PI) / 180;
  const [kLat, kLon] = [BigInt(Math.round(metresPerDegreeLat(phi))), BigInt(Math.round(metresPerDegreeLon(phi)))];
  const zone: Zone = { cLat: centre.lat, cLon: centre.lon, kLat, kLon, r: BigInt(Math.round(radiusMetres * MICRO)), a: [], b: [], c: [] };
  const placed = corners.map((corner) => offset(encodePoint(corner.lat, corner.lon), zone));
  for (let i = 0; i < MAX_CORNERS; i += 1) {
    // An unused edge is all zeros: every point is on its inner side.
    const [from, to] = i < placed.length ? [placed[i], placed[(i + 1) % placed.length]] : [{ x: 0n, y: 0n }, { x: 0n, y: 0n }];
    const [north, west] = [centimetres(to.y - from.y), centimetres(from.x - to.x)];
    zone.a.push(north + EDGE_OFFSET);
    zone.b.push(west + EDGE_OFFSET);
    zone.c.push(north * from.x + west * from.y + LIMIT_OFFSET);
  }
  return zone;
}

const centimetres = (micrometres: bigint) => BigInt(Math.round(Number(micrometres) / 10_000));

// How far east (x) and north (y) of the zone's centre a point is, in micrometres.
function offset(p: Point, zone: Pick<Zone, "cLat" | "cLon" | "kLat" | "kLon">): { x: bigint; y: bigint } {
  return { x: (p.lon - zone.cLon) * zone.kLon, y: (p.lat - zone.cLat) * zone.kLat };
}

// Squared distance in square micrometres, computed exactly as the circuit does.
export function distanceSquared(p: Point, zone: Zone): bigint {
  const { x, y } = offset(p, zone);
  return x * x + y * y;
}

// Whether the circuit would find the point inside.
export function isInside(p: Point, zone: Zone): boolean {
  const { x, y } = offset(p, zone);
  if (x * x + y * y > zone.r * zone.r) return false;
  return zone.a.every((a, i) => (a - EDGE_OFFSET) * x + (zone.b[i] - EDGE_OFFSET) * y + LIMIT_OFFSET <= zone.c[i]);
}

const EARTH_RADIUS_METRES = 6_371_008.8; // mean radius

// Great-circle distance in metres between two encoded points (haversine). For the
// phone's integrity checks; the circuit never uses it.
export function metresBetween(a: Point, b: Point): number {
  const radians = (v: bigint, offset: bigint) => (Number(v - offset) / MICRO) * (Math.PI / 180);
  const [lat1, lat2] = [radians(a.lat, LAT_OFFSET), radians(b.lat, LAT_OFFSET)];
  const dLon = radians(b.lon, LON_OFFSET) - radians(a.lon, LON_OFFSET);
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

// How far east (x) and north (y) of `from` a point lies, in metres, on the same flat
// map around `from` that the circuit uses.
export function offsetMetres(from: { lat: number; lon: number }, to: { lat: number; lon: number }): { x: number; y: number } {
  const phi = (from.lat * Math.PI) / 180;
  return { x: (to.lon - from.lon) * metresPerDegreeLon(phi), y: (to.lat - from.lat) * metresPerDegreeLat(phi) };
}

// ---------------- areas ----------------

const FIT_SLACK_METRES = 0.5; // for rounding, well under GPS error

// The shape with these corners, given in any order. Whichever corners lie inside the
// others, or on a line between two of them, are left out, so it never has a dent.
export function shapeWith(corners: readonly Corner[]): Shape {
  const hull = outline(corners);
  if (hull.length < 3) throw new RangeError("a shape needs three corners that aren't in a line");
  if (hull.length > MAX_CORNERS) throw new RangeError(`a shape has at most ${MAX_CORNERS} corners, got ${hull.length}`);
  const middle = (values: number[]) => Math.round(((Math.min(...values) + Math.max(...values)) / 2) * MICRO) / MICRO;
  const centre = { lat: middle(hull.map((c) => c.lat)), lon: middle(hull.map((c) => c.lon)) };
  const farthest = Math.max(...placedAround(centre, hull).map(({ x, y }) => Math.hypot(x, y)));
  return { ...centre, radiusMetres: Math.floor(farthest) + 1, corners: hull };
}

// The corners on the outside, anticlockwise from the westernmost (Andrew's monotone chain).
function outline(corners: readonly Corner[]): Corner[] {
  const micro = (degrees: number) => Math.round(degrees * MICRO);
  const points = corners.map((c) => ({ x: micro(c.lon), y: micro(c.lat) })).sort((p, q) => p.x - q.x || p.y - q.y);
  const half = (path: typeof points) => {
    const kept: typeof points = [];
    for (const p of path) {
      while (kept.length > 1 && turn(kept[kept.length - 2], kept[kept.length - 1], p) <= 0) kept.pop();
      kept.push(p);
    }
    return kept.slice(0, -1);
  };
  return [...half(points), ...half([...points].reverse())].map(({ x, y }) => ({ lat: y / MICRO, lon: x / MICRO }));
}

type Spot = { x: number; y: number };

// Positive if going from p to q to r turns left. Twice the area of the triangle between them.
const turn = (p: Spot, q: Spot, r: Spot) => (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);

// Each corner in metres east and north of a centre.
export function placedAround(centre: Corner, corners: readonly Corner[]): Spot[] {
  return corners.map((c) => offsetMetres(centre, c));
}

// How far inside each edge of a shape a spot is, in metres; negative if it is outside.
function depths(corners: Spot[], spot: Spot): number[] {
  return corners.map((p, i) => {
    const q = corners[(i + 1) % corners.length];
    return turn(p, q, spot) / Math.hypot(q.x - p.x, q.y - p.y);
  });
}

// Whether all of `inner` lies inside `outer`.
export function contains(outer: Shape, inner: Shape): boolean {
  const corners = placedAround(outer, outer.corners ?? []);
  // What must fit: each corner of a shape, or a circle's centre with its radius to spare.
  const parts = inner.corners ? placedAround(outer, inner.corners) : [offsetMetres(outer, inner)];
  const margin = (inner.corners ? 0 : inner.radiusMetres) - FIT_SLACK_METRES;
  return parts.every((p) => (corners.length ? depths(corners, p).every((d) => d >= margin) : Math.hypot(p.x, p.y) + margin <= outer.radiusMetres));
}

// Only the area, without whatever else an object says about it.
export function bareShape({ lat, lon, radiusMetres, corners }: Shape): Shape {
  return corners ? { lat, lon, radiusMetres, corners } : { lat, lon, radiusMetres };
}

// Whether the circuit would see the same area.
export function sameShape(a: Shape, b: Shape): boolean {
  return shapeText(a) === shapeText(b);
}

// An area in the circuit's own whole numbers: whoever writes it writes the same text.
export function shapeText({ lat, lon, radiusMetres, corners = [] }: Shape): string {
  const at = (c: Corner) => {
    const p = encodePoint(c.lat, c.lon);
    return `${p.lat},${p.lon}`;
  };
  return [at({ lat, lon }), Math.round(radiusMetres * MICRO), ...corners.map(at)].join(";");
}

// The size of an area, in square metres.
export function areaOf(shape: Shape): number {
  if (!shape.corners) return Math.PI * shape.radiusMetres ** 2;
  const spots = placedAround(shape, shape.corners);
  return spots.slice(2).reduce((sum, r, i) => sum + turn(spots[0], spots[i + 1], r), 0) / 2;
}

// How wide an area is where it is narrowest, in metres.
export function widthOf(shape: Shape): number {
  if (!shape.corners) return 2 * shape.radiusMetres;
  const spots = placedAround(shape, shape.corners);
  const across = spots.map((_, edge) => Math.max(...spots.map((s) => depths(spots, s)[edge])));
  return Math.min(...across);
}

// The spot someone typed, in degrees. A field left blank keeps `now`'s value. A string says
// what's wrong instead.
export function typedSpot(lat: string, lon: string, now: { lat: number; lon: number }): { lat: number; lon: number } | string {
  if (!lat.trim() && !lon.trim()) return "Type a latitude, a longitude or both.";
  const spot = { lat: lat.trim() ? Number(lat) : now.lat, lon: lon.trim() ? Number(lon) : now.lon };
  if (!(Math.abs(spot.lat) <= 90)) return "The latitude must be a number from -90 to 90.";
  if (!(Math.abs(spot.lon) <= 180)) return "The longitude must be a number from -180 to 180.";
  return spot;
}

// Big integers travel as decimal strings, because JSON has none. Anything else is refused.
export function bigFromJson(value: unknown, name: string): bigint {
  if (typeof value !== "string" || !/^\d{1,80}$/.test(value)) throw new TypeError(`${name} must be a decimal string`);
  return BigInt(value);
}
