// Figures that more than one page of the lab quotes, worked out from the results.

import { last, moments, simulated } from "./results.ts";
import { questionsUntil } from "./scale.ts";

export const LIMIT = 199; // m: how wide an area QueryGuard always leaves, by default

export const STRATEGIES = [
  ["halving", "Halving what is left"],
  ["trilateration", "Trilateration"],
  ["greedy", "The most telling question first"],
] as const;

type Phones = Pick<typeof simulated, "momentFor">;
const ends = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;

// Over the three attackers: how many questions it takes to place nine phones in ten within 50 m
// when any circle is allowed, and how far off they typically end under QueryGuard.
export const needed = (phones: Phones) => ends(STRATEGIES.map(([s]) => questionsUntil(phones.momentFor(s, "any circle").error.within50, 0.9) ?? moments.questions));
export const stuck = (phones: Phones) => ends(STRATEGIES.map(([s]) => last(phones.momentFor(s, "queryguard").error.median)));

export const between = ([low, high]: readonly [number, number]) => (Math.round(low) === Math.round(high) ? `${Math.round(low)}` : `${Math.round(low)} to ${Math.round(high)}`);
