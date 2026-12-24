// What the lab's charts are drawn in: a colour stands for the rules in force, the same in every
// chart. lab.css has each for a light and a dark room. All four can be told apart with any kind
// of colour vision.

export const GUARD = "var(--guard)"; // QueryGuard
export const LOOSE = "var(--loose)"; // any circle, or a guard that looks first
export const HALF = "var(--half)"; // registered zones, with only a daily limit or none
export const GRID = "var(--grid-centres)"; // any radius, centred on the grid
export const OTHER = "var(--other)"; // simpler ways to share a place

// A whole split into what came of it, from the best outcome to the worst.
export const LESS = "var(--guard-less)"; // answered, but not quite as asked
export const STOPPED = "var(--stopped)";
export const STOPPED_TOO = "var(--stopped-too)";
export const NOTHING = "var(--nothing)"; // no proof
