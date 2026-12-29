// The integrity checks the phone runs on its own readings when it seals a batch, how
// their counts become an assurance level, and the gate that turns a level into PROCEED,
// STEP-UP or DENY. All of it is plain arithmetic: no keys, no proofs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePoint } from "../packages/core/src/geo.ts";
import type { Reading } from "../packages/core/src/commitment.ts";
import {
  assess,
  checkReadings,
  decide,
  followRest,
  gateFor,
  integrityLine,
  isIntegrity,
  stepUpPasses,
  taints,
  worstOf,
  CLEAN,
  TAINT_SECONDS,
  type Assurance,
  type Integrity,
} from "../packages/core/src/integrity.ts";

const SITE = { lat: 18.921984, lon: 72.834654 };
const T0 = 1_766_300_000;
const NORTH = 1 / 110_700; // degrees of latitude per metre here

// A reading `north` metres north of the site at time t, with the fix's accuracy in metres.
function at(north: number, t: number, accuracy?: number, simulated?: boolean): Reading {
  return { ...encodePoint(SITE.lat + north * NORTH, SITE.lon), t, accuracy, simulated };
}

// A walk north at 1.4 m/s, one reading every 10 s, with good 8 m fixes.
function walk(from: number, to: number, startNorth = 0): Reading[] {
  const out: Reading[] = [];
  for (let t = from; t <= to; t += 10) out.push(at(startNorth + 1.4 * (t - from), t, 8));
  return out;
}

const counts = (i: Partial<Integrity>): Integrity => ({ ...CLEAN, readings: 10, ...i });

test("a steady walk with good fixes passes every check", () => {
  const i = checkReadings(walk(T0, T0 + 300));
  assert.deepEqual(i, { readings: 31, simulated: 0, jumps: 0, glides: 0, coarse: 0, tooPrecise: 0, gaps: 0, clockOff: false });
  assert.deepEqual(assess(i), { score: 100, level: "high", findings: [] });
});

test("a step faster than any road speed is a jump, after allowing for both fixes' accuracy", () => {
  // 1 km in 10 s with 8 m fixes: about 99 m/s.
  assert.equal(checkReadings([at(0, T0, 8), at(1000, T0 + 10, 8)]).jumps, 1);
  // 600 m in 10 s: fast (about 59 m/s), but possible on a highway.
  assert.equal(checkReadings([at(0, T0, 8), at(600, T0 + 10, 8)]).jumps, 0);
  // The same 1 km with two 400 m fixes: each could be 400 m off, so it may be 200 m.
  assert.equal(checkReadings([at(0, T0, 400), at(1000, T0 + 10, 400)]).jumps, 0);
  // Each of these could be 100 m off, which leaves 800 m: about 79 m/s.
  assert.equal(checkReadings([at(0, T0, 100), at(1000, T0 + 10, 100)]).jumps, 1);
  // A fix with no accuracy gets no allowance.
  assert.equal(checkReadings([at(0, T0), at(800, T0 + 10)]).jumps, 1);
});

test("two fixes in the same second at different places are a jump; at the same place they aren't", () => {
  assert.equal(checkReadings([at(0, T0, 8), at(100, T0, 8)]).jumps, 1);
  assert.equal(checkReadings([at(0, T0, 8), at(5, T0, 8)]).jumps, 0); // within the fixes' accuracy
});

test("the step from the previous batch's last reading is checked too", () => {
  const previous = at(-5000, T0 - 10, 8); // 5 km south, ten seconds earlier
  assert.equal(checkReadings(walk(T0, T0 + 60), previous).jumps, 1);
  assert.equal(checkReadings(walk(T0, T0 + 60), at(-10, T0 - 10, 8)).jumps, 0);
  // Five kilometres over two hours is a stroll, not a jump, but the two hours are a gap.
  assert.deepEqual(
    [checkReadings(walk(T0, T0 + 60), at(-5000, T0 - 7200, 8)).jumps, checkReadings(walk(T0, T0 + 60), at(-5000, T0 - 7200, 8)).gaps],
    [0, 1],
  );
});

test("a phone whose GPS travels while its motion sensor says it lies still is gliding", () => {
  const step = (metres: number, still?: boolean, accuracy = 8) => checkReadings([at(0, T0, accuracy), { ...at(metres, T0 + 60, accuracy), still }]).glides;
  assert.equal(step(300, true), 1); // 18 km/h for a minute, without a tremor
  assert.equal(step(300, false), 0); // moving, and it knows it
  assert.equal(step(300), 0); // no motion sensor
  assert.equal(step(147, true), 0); // GPS wander: 100 m, and three times both fixes' accuracy
  assert.equal(step(149, true), 1);
  assert.equal(step(330, true, 40), 0); // between tall buildings a fix is off by twice its accuracy now and then
  assert.equal(step(345, true, 40), 1);
  assert.equal(step(600, true, 400), 0); // two coarse fixes may be the same spot
  const smooth = [0, 1, 2, 3, 4].map((k) => ({ ...at(k * 200, T0 + k * 30, 8), still: true }));
  assert.equal(checkReadings(smooth.slice(1), smooth[0]).glides, 4, "from the last reading of the batch before, too");
});

test("however slowly its GPS travels, a phone that lies still has gone nowhere", () => {
  // 5 km/h, a fix every 10 s. No step is long, but from where the phone came to rest they add up.
  const stroll = (seconds: number, moved?: number) =>
    Array.from({ length: seconds / 10 + 1 }, (_, k): Reading => ({ ...at(14 * k, T0 + 10 * k, 8), still: k > 0 && k !== moved }));
  assert.equal(checkReadings(stroll(100)).glides, 0, "140 m on, and two fixes good to 8 m allow 148");
  assert.equal(checkReadings(stroll(110)).glides, 1);
  assert.equal(checkReadings(stroll(210)).glides, 1, "counted again only when it has gone as far again");
  assert.equal(checkReadings(stroll(220)).glides, 2);
  assert.equal(checkReadings(stroll(150, 5)).glides, 0, "picked up on the way, it came to rest somewhere else");
  assert.equal(checkReadings(stroll(160, 5)).glides, 1);

  // Cut into batches, it is followed from one into the next.
  const all = stroll(210);
  let [rest, last, glides]: [Reading | undefined, Reading | undefined, number] = [undefined, undefined, 0];
  for (const batch of [all.slice(0, 5), all.slice(5, 10), all.slice(10)]) {
    glides += checkReadings(batch, last, false, rest).glides;
    rest = followRest(batch, rest ?? last).rest;
    last = batch.at(-1);
  }
  assert.equal(glides, 1);
  assert.deepEqual(followRest([...all].reverse()), followRest(all), "whatever order they come in");
});

test("fixes coarser than 50 m, and fixes claiming better than 1 m, are counted", () => {
  const i = checkReadings([at(0, T0, 8), at(0, T0 + 10, 60), at(0, T0 + 20, 0.5), at(0, T0 + 30, 50), at(0, T0 + 40)]);
  assert.deepEqual([i.coarse, i.tooPrecise], [1, 1]);
});

test("a fix's accuracy that isn't a usable number counts as no accuracy", () => {
  const i = checkReadings([at(0, T0, Number.NaN), at(0, T0 + 10, -3), at(0, T0 + 20, Number.POSITIVE_INFINITY)]);
  assert.deepEqual([i.coarse, i.tooPrecise], [0, 0]);
});

test("gaps of more than two minutes in recording are counted", () => {
  const readings = [at(0, T0, 8), at(0, T0 + 10, 8), at(0, T0 + 130, 8), at(0, T0 + 251, 8)];
  assert.equal(checkReadings(readings).gaps, 1); // 120 s is not a gap; 121 s is
});

test("simulated readings are counted, and the clock flag is carried as given", () => {
  const i = checkReadings([at(0, T0, 8, true), at(0, T0 + 10, 8, true), at(0, T0 + 20, 8)], undefined, true);
  assert.deepEqual([i.simulated, i.clockOff], [2, true]);
});

test("readings are checked in time order, whatever order they come in", () => {
  const ordered = [at(0, T0, 8), at(14, T0 + 10, 8), at(28, T0 + 20, 8)];
  assert.deepEqual(checkReadings([ordered[2], ordered[0], ordered[1]]), checkReadings(ordered));
});

test("the counts become a score from 0 to 100 and a level", () => {
  const cases: [Partial<Integrity>, number, string, string[]][] = [
    [{}, 100, "high", []],
    [{ gaps: 1 }, 90, "high", ["gaps"]],
    [{ gaps: 5 }, 70, "medium", ["gaps"]], // gaps cost at most 30
    [{ coarse: 4 }, 90, "high", ["coarse"]], // a few coarse fixes
    [{ coarse: 5 }, 70, "medium", ["coarse"]], // half or more
    [{ clockOff: true }, 70, "medium", ["clock-off"]],
    [{ coarse: 5, clockOff: true }, 40, "low", ["coarse", "clock-off"]],
    [{ tooPrecise: 1 }, 40, "low", ["too-precise"]],
    [{ jumps: 1 }, 0, "low", ["jump"]],
    [{ glides: 1 }, 40, "low", ["glide"]],
    [{ jumps: 1, glides: 1 }, 0, "low", ["jump", "glide"]],
    [{ jumps: 2, coarse: 10, gaps: 9, clockOff: true }, 0, "low", ["jump", "coarse", "gaps", "clock-off"]],
    [{ simulated: 10 }, 100, "high", ["simulated"]], // labelled, not penalised
  ];
  for (const [given, score, level, findings] of cases) {
    assert.deepEqual(assess(counts(given)), { score, level, findings }, JSON.stringify(given));
  }
});

test("the gate: HIGH proceeds, MEDIUM needs a step-up, LOW is denied", () => {
  assert.deepEqual([gateFor("high"), gateFor("medium"), gateFor("low")], ["proceed", "step-up", "deny"]);
});

test("a step-up passes only with a fresh batch: every reading after the question, and rated HIGH", () => {
  const askedAt = T0 + 400;
  assert.equal(stepUpPasses({ tFrom: askedAt, level: "high" }, askedAt), true);
  assert.equal(stepUpPasses({ tFrom: askedAt - 1, level: "high" }, askedAt), false);
  assert.equal(stepUpPasses({ tFrom: askedAt + 5, level: "medium" }, askedAt), false);
  assert.equal(stepUpPasses({ tFrom: askedAt + 5, level: "low" }, askedAt), false);
});

test("the decision follows from the assurance alone: the batch's rating, any taint, and any step-up", () => {
  const askedAt = T0 + 400;
  const high: Assurance = { score: 100, level: "high", findings: [], gate: "proceed", taintedBy: null, stepUp: null, site: null };
  const medium: Assurance = { ...high, score: 70, level: "medium", findings: ["coarse"], gate: "step-up" };
  const low: Assurance = { ...high, score: 0, level: "low", findings: ["jump"], gate: "deny" };
  const fresh = { root: "9", tFrom: askedAt + 5, tTo: askedAt + 5, level: "high" } as const;
  const suspect = { root: "8", tFrom: T0 + 320, tTo: T0 + 330, level: "low" } as const;
  const cases: [Assurance, string][] = [
    [high, "proved"],
    [{ ...high, taintedBy: suspect }, "denied"],
    [medium, "denied"], // no step-up
    [{ ...medium, stepUp: fresh }, "proved"],
    [{ ...medium, stepUp: { ...fresh, level: "medium" } }, "denied"],
    [{ ...medium, stepUp: { ...fresh, tFrom: askedAt - 1 } }, "denied"],
    [{ ...medium, stepUp: fresh, taintedBy: suspect }, "denied"],
    [low, "denied"],
    [{ ...low, stepUp: fresh }, "denied"], // a fresh fix can't rescue a LOW batch
    [{ ...high, stepUp: { ...fresh, level: "low" } }, "proved"], // a step-up the gate didn't ask for doesn't count
    [{ ...high, site: "seen" }, "proved"],
    [{ ...high, site: "missing" }, "denied"], // the zone has a site key, and no code came with the proof
    [{ ...medium, stepUp: fresh, site: "missing" }, "denied"],
    [{ ...medium, site: "seen" }, "denied"], // a code doesn't stand in for a step-up
  ];
  for (const [assurance, decision] of cases) assert.equal(decide(assurance, askedAt), decision, JSON.stringify(assurance));
});

test("a low-rated batch taints windows within an hour of it, on either side, and no further", () => {
  const low = { tFrom: T0, tTo: T0 + 60 };
  assert.equal(TAINT_SECONDS, 3600);
  assert.equal(taints(low, { tStart: T0 + 10, tEnd: T0 + 20 }), true); // inside it
  assert.equal(taints(low, { tStart: T0 + 60 + 3600, tEnd: T0 + 60 + 4000 }), true); // starts an hour after it
  assert.equal(taints(low, { tStart: T0 + 60 + 3601, tEnd: T0 + 60 + 4000 }), false);
  assert.equal(taints(low, { tStart: T0 - 5000, tEnd: T0 - 3600 }), true); // ends an hour before it
  assert.equal(taints(low, { tStart: T0 - 5000, tEnd: T0 - 3601 }), false);
});

test("the signed form of the counts changes with every one of them", () => {
  const base = counts({});
  const lines = new Set([
    integrityLine(base),
    integrityLine({ ...base, readings: 11 }),
    integrityLine({ ...base, simulated: 1 }),
    integrityLine({ ...base, jumps: 1 }),
    integrityLine({ ...base, glides: 1 }),
    integrityLine({ ...base, coarse: 1 }),
    integrityLine({ ...base, tooPrecise: 1 }),
    integrityLine({ ...base, gaps: 1 }),
    integrityLine({ ...base, clockOff: true }),
  ]);
  assert.equal(lines.size, 9);
  assert.ok(!integrityLine(base).includes("\n"));
});

test("only well-formed counts are accepted from a phone", () => {
  assert.equal(isIntegrity(counts({})), true);
  assert.equal(isIntegrity(checkReadings(walk(T0, T0 + 60), at(-10, T0 - 10, 8))), true);
  const bad: unknown[] = [
    null,
    "clean",
    counts({ readings: 0 }),
    counts({ readings: 1025 }), // more than a batch holds
    counts({ jumps: -1 }),
    counts({ gaps: 1.5 }),
    counts({ coarse: 11 }), // more coarse fixes than readings
    counts({ simulated: 11 }),
    counts({ tooPrecise: 11 }),
    counts({ jumps: 11 }),
    counts({ glides: 11 }),
    { ...counts({}), glides: undefined }, // sealed by an older version of the app
    counts({ gaps: 11 }),
    { ...counts({}), clockOff: "no" },
    { ...counts({}), jumps: undefined },
  ];
  for (const value of bad) assert.equal(isIntegrity(value), false, JSON.stringify(value));
});

test("several batches together are as good as the worst of them", () => {
  const batches = [{}, { gaps: 1 }, { coarse: 11 }, { clockOff: true }].map((change) => ({ integrity: { readings: 11, ...CLEAN, ...change } }));
  assert.deepEqual(worstOf(batches), { score: 70, level: "medium", findings: ["coarse"] }, "of two equals, the first");
  assert.deepEqual(worstOf(batches.slice(0, 1)), { score: 100, level: "high", findings: [] });
});
