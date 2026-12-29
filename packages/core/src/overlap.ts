// Overlap tracking (phase 5): how small an area answers can place a phone in when a
// verifier puts them together.
//
// A yes says the phone was in the zone; no proof is read as "it wasn't". Answers combine
// when they are about the same place: two yeses give the overlap of their zones, a yes
// and a no give what is left of the first. But only the phone's owner knows which answers
// belong together. Someone at home on Monday night and again on Tuesday night is in the
// same place, whatever they answered from work in between, and a "no" given from work
// says nothing about home.
//
// So nothing here guesses. An area counts if ANY choice of the answers gives it. For each
// point of the map, take every answer that agrees with the phone being there: the points
// that agree with all of those answers are the closest that point can be told apart.
// QueryGuard refuses a question if a yes or a no to it would make one of those areas
// smaller than the policy allows. Extra answers in the list can only make it stricter.
//
// This looks only at the zones asked about and the answers given, never at where the
// phone is. The verifier could work out the same refusal itself, so a refusal tells it
// nothing new.

import { offsetMetres, placedAround, reachOn, type Shape } from "./geo.ts";

// The answers one organisation has had about one zone.
export type Told = { zone: Shape; yes: boolean; no: boolean };

const NOTHING = 1; // m²: a leftover smaller than this is rounding, not a place
const LINES = 64; // measuring lines in each strip of the map

// A zone on a flat map in metres: a circle, which reaches `rx` east and `ry` north of its
// middle, or the convex shape its corners make, with the circle around it.
type Area = { x: number; y: number; rx: number; ry: number; corners?: { x: number; y: number }[]; yes: boolean; no: boolean };
// A piece of the map: the answers that agree with a phone being there, and its size.
type Piece = { agrees: bigint; placed: boolean; asked: boolean; area: number };

// The smallest area, in m², that a yes or a no about `zone` could place the phone in,
// together with any choice of what this organisation was told before. Infinity if the
// answer is already implied, so it can't add anything.
export function narrowestAfter(zone: Shape, told: readonly Told[]): number {
  const asked = areaOn(zone, zone);
  const areas = told.map((t) => areaOn(zone, t.zone, t));
  // A zone matters if it touches the one asked about, or cuts into a yes that does.
  const places = areas.filter((d) => d.yes && touch(d, asked));
  const matters = areas.filter((d) => places.includes(d) || (d.no && [asked, ...places].some((p) => touch(d, p))));
  const pieces = cut(matters, asked);
  let smallest = Number.POSITIVE_INFINITY;
  for (const { agrees, placed } of kinds(pieces)) {
    let [inside, outside] = [0, placed ? 0 : Number.POSITIVE_INFINITY]; // with no yes, "elsewhere" is the rest of the world
    for (const p of pieces) {
      if ((p.agrees & agrees) !== agrees) continue;
      if (p.asked) inside += p.area;
      else outside += p.area;
    }
    // The question narrows this choice of answers only if it could go either way.
    if (inside > NOTHING && outside > NOTHING) smallest = Math.min(smallest, inside, outside);
  }
  return smallest;
}

// The smallest area the answers so far can place the phone in. Infinity without a yes.
export function closestPlacing(told: readonly Told[]): number {
  if (!told.some((t) => t.yes)) return Number.POSITIVE_INFINITY;
  const areas = told.map((t) => areaOn(told[0].zone, t.zone, t));
  const places = areas.filter((d) => d.yes);
  const pieces = cut(areas.filter((d) => d.yes || places.some((p) => touch(d, p))));
  let smallest = Number.POSITIVE_INFINITY;
  for (const { agrees, placed } of kinds(pieces)) {
    if (!placed) continue;
    const area = pieces.reduce((sum, p) => ((p.agrees & agrees) === agrees ? sum + p.area : sum), 0);
    if (area > NOTHING) smallest = Math.min(smallest, area);
  }
  return smallest;
}

// A zone on the map centred on `origin`.
function areaOn(origin: Shape, zone: Shape, answers: { yes: boolean; no: boolean } = { yes: false, no: false }): Area {
  const reach = reachOn(origin, zone);
  const area: Area = { ...offsetMetres(origin, zone), rx: reach.x, ry: reach.y, yes: answers.yes, no: answers.no };
  if (zone.corners) area.corners = placedAround(origin, zone.corners);
  return area;
}

// Whether two areas could share anything, going by the circles around them.
const touch = (a: Area, b: Area) => Math.hypot(a.x - b.x, a.y - b.y) < Math.max(a.rx, a.ry) + Math.max(b.rx, b.ry);

// The heights where an area's outline starts, ends or has a corner.
const levels = (d: Area) => (d.corners ? d.corners.map((c) => c.y) : [d.y - d.ry, d.y + d.ry]);

// Where the line at height y enters and leaves an area: once each, as none has a dent.
function across(d: Area, y: number): [number, number] | undefined {
  if (!d.corners) {
    const squared = 1 - ((y - d.y) / d.ry) ** 2;
    return squared > 0 ? [d.x - d.rx * Math.sqrt(squared), d.x + d.rx * Math.sqrt(squared)] : undefined;
  }
  const crossed = d.corners.flatMap((p, i) => {
    const q = d.corners![(i + 1) % d.corners!.length];
    return p.y < y !== q.y < y ? [p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x)] : [];
  });
  return crossed.length === 2 ? [Math.min(...crossed), Math.max(...crossed)] : undefined;
}

// One entry for each different set of agreeing answers.
function kinds(pieces: Piece[]): Piece[] {
  return [...new Map(pieces.map((p) => [p.agrees, p])).values()];
}

// Cut the part of the map covered by `asked` and the yes zones into pieces along the
// edges of every zone, and measure each piece. The map is measured line by line: along a
// line, every piece starts and ends exactly where an outline crosses it. The lines are
// closest together at the top and bottom of each circle, where its width changes fastest.
function cut(zones: Area[], asked?: Area): Piece[] {
  const all = asked ? [...zones, asked] : zones;
  const bit = (i: number) => 1n << BigInt(i);
  const mask = (keep: (d: Area) => boolean) => all.reduce((m, d, i) => (keep(d) ? m | bit(i) : m), 0n);
  const [yes, no, askedBit] = [mask((d) => d.yes), mask((d) => d.no), asked ? bit(all.length - 1) : 0n];
  const covered = yes | askedBit;

  const areas = new Map<bigint, number>(); // the zones a piece lies in -> its area
  const edges = [...new Set(all.flatMap(levels))].sort((a, b) => a - b);
  for (let e = 1; e < edges.length; e += 1) {
    const [middle, half] = [(edges[e] + edges[e - 1]) / 2, (edges[e] - edges[e - 1]) / 2];
    for (let line = 0; line < LINES; line += 1) {
      const turn = ((line + 0.5) / LINES - 0.5) * Math.PI;
      const y = middle + half * Math.sin(turn);
      const thickness = (half * Math.cos(turn) * Math.PI) / LINES;
      const crossings: { x: number; zone: bigint }[] = [];
      all.forEach((d, i) => {
        const found = across(d, y);
        if (found) crossings.push({ x: found[0], zone: bit(i) }, { x: found[1], zone: bit(i) });
      });
      crossings.sort((a, b) => a.x - b.x);
      let within = 0n;
      for (let c = 0; c < crossings.length; c += 1) {
        if ((within & covered) !== 0n) {
          const length = crossings[c].x - crossings[c - 1].x;
          if (length > 0) areas.set(within, (areas.get(within) ?? 0) + length * thickness);
        }
        within ^= crossings[c].zone;
      }
    }
  }
  const shift = BigInt(all.length);
  return [...areas].map(([within, area]) => ({
    agrees: (within & yes) | ((no & ~within) << shift),
    placed: (within & yes) !== 0n,
    asked: (within & askedBit) !== 0n,
    area,
  }));
}
