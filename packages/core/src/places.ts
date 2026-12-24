// Remembered places: the one spot a phone answers from while it stays somewhere.
//
// Two GPS fixes at one place differ by metres. Each answer on its own hides that, but the
// answers of many nights are about many slightly different spots, and the overlap limit
// (overlap.ts), which counts on a phone at home being in one place, can be worn down: in
// the attack lab, two weeks of nightly questions placed 11 of 60 phones in a smaller area
// than it promises. Fresh random noise would make that worse. What helps is saying the
// same thing every time, as Android's own coarse location does.
//
// So when a phone has stayed within 50 m for three minutes, the middle of those fixes
// becomes a remembered place. From then on, and on every later visit, readings within
// reach of it are sealed at that one spot. On the move, readings are sealed as they are.
//
// The integrity checks still run on the fixes themselves. The cost is accuracy: near a
// remembered place, a phone can be up to 75 m from where it answers.

import { metresBetween, type Point } from "./geo.ts";

const JOIN_METRES = 50; // this near a remembered place, the phone is there
const LEAVE_METRES = 75; // and stays there until it is this far away
const DWELL_SECONDS = 180; // how long a stay takes to become a place
const DWELL_FIXES = 5; // and how many fixes at least
const DWELL_GAP = 60; // s: a longer gap between fixes starts the count again
const PASSING_FIXES = 30; // a place with fewer was only a stop
const FORGET_STOP = 86_400;
const FORGET_PLACE = 90 * 86_400;

export type Place = Point & { fixes: number; last: number };
export type PlacesState = {
  places: Place[];
  here: number | null; // which of them the phone is at
  recent: (Point & { t: number })[]; // the fixes of a stay that isn't a place yet
};

const near = (a: Point, b: Point, metres: number) => metresBetween(a, b) <= metres;

export class Places {
  #state: PlacesState;

  constructor(saved?: PlacesState) {
    this.#state = saved ? { places: saved.places.map((p) => ({ ...p })), here: saved.here, recent: [...saved.recent] } : { places: [], here: null, recent: [] };
  }

  get state(): PlacesState {
    return this.#state;
  }

  // Where to seal a fix taken at `t`: at the remembered place the phone is in, or as it is.
  settle(fix: Point, t: number): Point {
    this.#forget(t);
    const s = this.#state;
    if (s.here === null || !near(fix, s.places[s.here], LEAVE_METRES)) s.here = this.#nearest(fix);
    if (s.here === null) s.here = this.#dwell(fix, t);
    if (s.here === null) return fix;
    s.recent = [];
    const place = s.places[s.here];
    place.fixes += 1;
    place.last = t;
    return { lat: place.lat, lon: place.lon };
  }

  #nearest(fix: Point): number | null {
    let [found, least] = [null as number | null, JOIN_METRES];
    this.#state.places.forEach((p, i) => {
      const away = metresBetween(fix, p);
      if (away <= least) [found, least] = [i, away];
    });
    return found;
  }

  // Count this fix towards a stay. Once the stay is long enough, its middle is a new place.
  #dwell(fix: Point, t: number): number | null {
    const s = this.#state;
    const last = s.recent.at(-1);
    if (last && t - last.t > DWELL_GAP) s.recent = [];
    s.recent.push({ ...fix, t });
    // Only the latest run of fixes that are all near their own middle.
    while (s.recent.length > 1 && !s.recent.every((p) => near(p, middle(s.recent), JOIN_METRES))) s.recent.shift();
    if (s.recent.length < DWELL_FIXES || t - s.recent[0].t < DWELL_SECONDS) return null;
    s.places.push({ ...middle(s.recent), fixes: s.recent.length, last: t });
    return s.places.length - 1;
  }

  #forget(t: number): void {
    const s = this.#state;
    const kept = s.places.filter((p, i) => i === s.here || t - p.last <= (p.fixes < PASSING_FIXES ? FORGET_STOP : FORGET_PLACE));
    if (kept.length === s.places.length) return;
    const here = s.here === null ? undefined : s.places[s.here];
    s.places = kept;
    s.here = here ? kept.indexOf(here) : null;
  }
}

// The median, so one stray fix doesn't pull it away.
function middle(points: readonly Point[]): Point {
  const median = (values: bigint[]) => values.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[values.length >> 1];
  return { lat: median(points.map((p) => p.lat)), lon: median(points.map((p) => p.lon)) };
}
