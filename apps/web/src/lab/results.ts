// What the attack lab measured: the files sim/run.py wrote, and the figures the text quotes.

import moments from "#results/one-moment.json";
import realMoments from "#results/one-moment-geolife.json";
import nights from "#results/many-nights.json";
import pooling from "#results/pooling.json";
import realPooling from "#results/pooling-geolife.json";
import refusals from "#results/refusals.json";
import realRefusals from "#results/refusals-geolife.json";
import spoofing from "#results/spoofing.json";
import tradeOff from "#results/trade-off.json";
import usefulness from "#results/usefulness.json";
import watch from "#results/watch.json";
import type { Step } from "./WatchMap.tsx";
import type { Spot } from "./scale.ts";

export { moments, nights, pooling, refusals, spoofing, tradeOff, usefulness };

export const attack = {
  region: watch.region as unknown as readonly [number, number, number, number],
  place: watch.place as unknown as readonly [number, number],
  steps: Object.fromEntries(watch.attacks.map((a) => [a.rules, a.steps.map((s) => ({ ...s, spot: s.spot as unknown as Spot, guess: s.guess as unknown as readonly [number, number] }))])) as Record<
    "any circle" | "queryguard",
    Step[]
  >,
};

function only<T>(found: T | undefined, name: string): T {
  if (found === undefined) throw new Error(`the results have no ${name}: run python sim/run.py`);
  return found;
}

// The experiments about a single moment, on simulated phones or on real GPS traces.
const about = (found: { moments: typeof moments; pooling: typeof pooling; refusals: typeof refusals }) => ({
  phones: found.moments.phones,
  momentFor: (strategy: string, rules: string) => only(found.moments.series.find((s) => s.strategy === strategy && s.rules === rules), `${strategy}, ${rules}`),
  poolingFor: (rules: string) => only(found.pooling.series.find((s) => s.rules === rules), rules),
  refusalsFor: (guard: string, style: string) => only(found.refusals.series.find((s) => s.guard === guard && s.refusals === style), `${guard}, ${style}`),
});
export const simulated = about({ moments, pooling, refusals });
export const real = { ...about({ moments: realMoments, pooling: realPooling, refusals: realRefusals }), persons: realMoments.persons };

export const { momentFor, poolingFor, refusalsFor } = simulated;
export const nightsFor = (rules: string) => only(nights.series.find((s) => s.rules === rules), rules);
export const useFor = (name: string, limit: number | null) => only(usefulness.cases.find((c) => c.case === name && c.limit === limit), `${name}, ${limit}`).share;
// Three organisations at one site, with one zone for all of them or one each.
export const togetherFor = (zones: "one" | "own", limit: number | null) => only(usefulness.together.find((t) => t.zones === zones && t.limit === limit), `${zones}, ${limit}`);

export const last = <T,>(values: readonly T[]): T => values[values.length - 1];
