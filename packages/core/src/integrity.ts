// Integrity checks and the assurance gate (phase 4).
//
// A proof shows that a committed reading was inside the zone. It can't show that the
// reading came from honest GPS. These checks look for the signs a browser can see:
//   - jumps: a step between two fixes faster than any road speed, after allowing for
//     each fix's own accuracy (the step from the previous batch's last fix counts too);
//   - glides: a position more than 100 m from where the phone came to rest, while its motion
//     sensor says it has lain still ever since. This is what a fake looks like on a phone
//     that is really on a desk, however slowly it moves. One fix in three is off by more than
//     its accuracy, and a phone at rest takes many, so three times that is allowed for each;
//   - coarse fixes, worse than 50 m;
//   - fixes claiming better than 1 m, which phone GPS doesn't deliver but fake-location
//     tools often report;
//   - gaps of more than two minutes in recording;
//   - a phone clock more than 30 s off the server's;
//   - readings from the phone app's simulator. These are labelled, not penalised, so the
//     demo can run indoors.
// The server adds one thing it sees for itself: whether a batch came late, more than ten
// minutes after its last reading. The rules may let it count all the same, for phones that were
// out of touch (Policy.acceptLate). But a phone that hasn't met the server's clock since could
// have made its readings afterwards, so a late batch rates MEDIUM at best.
// Detecting mock-location apps, Play Integrity and hardware-backed keys need the Android
// app. GPS-against-network checks need a location source the server doesn't have yet.
//
// The checks run on the phone when it seals a batch, because only the phone has the
// coordinates. Only the counts leave the phone, signed into the batch's commitment: no
// positions, speeds or accuracies. Phone, server and verifier then rate the counts with
// the same rules, and the gate turns the rating into a decision:
//   HIGH   -> PROCEED: the proof counts.
//   MEDIUM -> STEP-UP: the proof counts only with a fresh fix, recorded after the
//             question and sealed in a batch of its own that rates HIGH.
//   LOW    -> DENY. The batch also taints the phone's other evidence from an hour before it
//             to an hour after it, so a phone can't shake off one suspicious fix by
//             answering from the batch next to it.
//
// A modified phone app could report clean counts for fake readings. The Android app's
// Play Integrity check is what makes the counts trustworthy; on the web they show what
// an honest app saw. The weights and thresholds are a first guess, to be tuned on
// recorded traces. docs/attack-lab.md shows what they catch, and what they let through.
//
// A zone with a site key asks for more than a good rating: a proof that a phone was inside
// it counts only with a code scanned from the site's own screen (siteCode.ts).

import { metresBetween } from "./geo.ts";
import { TREE_DEPTH } from "./params.ts";
import type { Reading } from "./commitment.ts";
import type { Span, Window } from "./protocol.ts";

export type Integrity = {
  readings: number; // readings in the batch
  simulated: number; // of them, from the phone app's simulator instead of GPS
  jumps: number; // steps into a reading that were faster than MAX_SPEED
  glides: number; // times it got more than GLIDE_METRES away while lying still
  coarse: number; // readings with accuracy worse than COARSE_METRES
  tooPrecise: number; // readings claiming accuracy better than PRECISE_METRES
  gaps: number; // steps into a reading that came more than MAX_GAP after the one before
  clockOff: boolean; // the phone's clock was more than MAX_CLOCK_SKEW off when it sealed
};

export const CHECKS = {
  maxSpeed: 70, // m/s, about 250 km/h: faster than any road or ordinary train
  glideMetres: 100,
  glideDoubt: 3, // how many times its accuracy a fix may be off
  coarseMetres: 50,
  preciseMetres: 1,
  maxGap: 120, // s
  maxClockSkew: 30, // s
} as const;

// A batch with nothing wrong, apart from how many readings it holds.
export const CLEAN = { simulated: 0, jumps: 0, glides: 0, coarse: 0, tooPrecise: 0, gaps: 0, clockOff: false } as const satisfies Omit<Integrity, "readings">;

export type Level = "high" | "medium" | "low";
export type Finding = "jump" | "glide" | "too-precise" | "coarse" | "gaps" | "clock-off" | "late" | "simulated";
export type Assessment = { score: number; level: Level; findings: Finding[] };
export type Gate = "proceed" | "step-up" | "deny";

// A low-rated batch taints the phone's evidence this long before and after it.
export const TAINT_SECONDS = 3600;

// A batch that reaches the server later than this after its last reading is late.
export const LATE_AFTER = 600; // s
const LATE_SCORE = 70; // the most it can have then
export const isLate = (c: { tTo: number; receivedAt: number }) => c.receivedAt > c.tTo + LATE_AFTER;

const usable = (accuracy: number | undefined): number | undefined =>
  typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : undefined;

// How far apart two readings are at least, in metres, if each fix may be off by its accuracy
// this many times over.
const apart = (a: Reading, b: Reading, doubt = 1) => Math.max(0, metresBetween(a, b) - doubt * ((usable(a.accuracy) ?? 0) + (usable(b.accuracy) ?? 0)));

const inOrder = (readings: readonly Reading[]) => [...readings].sort((a, b) => a.t - b.t);

// Follow a phone through its readings from `rest`, the one it came to rest at. A reading
// taken after it moved, or without knowing, is a new place to rest. While it lies still it
// goes nowhere, so a position far from there is a glide, and the next is counted from it.
export function followRest(readings: readonly Reading[], rest?: Reading): { rest?: Reading; glides: number } {
  let glides = 0;
  for (const r of inOrder(readings)) {
    const gone = rest !== undefined && r.still === true && apart(rest, r, CHECKS.glideDoubt) > CHECKS.glideMetres;
    if (gone) glides += 1;
    if (gone || rest === undefined || r.still !== true) rest = r;
  }
  return { rest, glides };
}

// Run the checks over a batch's readings. `previous` is the last reading of the batch
// before, so the step into this batch is checked too, and `rest` the reading the phone had
// come to rest at by then.
export function checkReadings(readings: Reading[], previous?: Reading, clockOff = false, rest = previous): Integrity {
  const ordered = inOrder(readings);
  const { glides } = followRest(ordered, rest);
  const counts: Integrity = { readings: readings.length, ...CLEAN, glides, clockOff };
  for (const r of ordered) {
    const accuracy = usable(r.accuracy);
    if (r.simulated === true) counts.simulated += 1;
    if (accuracy !== undefined && accuracy > CHECKS.coarseMetres) counts.coarse += 1;
    if (accuracy !== undefined && accuracy < CHECKS.preciseMetres) counts.tooPrecise += 1;
  }
  const steps = previous ? [previous, ...ordered] : ordered;
  for (let i = 1; i < steps.length; i += 1) {
    const [a, b] = [steps[i - 1], steps[i]];
    const [seconds, travelled] = [b.t - a.t, apart(a, b)];
    if (seconds <= 0 ? travelled > 0 : travelled / seconds > CHECKS.maxSpeed) counts.jumps += 1;
    if (seconds > CHECKS.maxGap) counts.gaps += 1;
  }
  return counts;
}

// The rating. Penalties add up from 100: a jump is fatal, a glide or a fix claiming better
// than 1 m nearly so, and coarse fixes, gaps and a wrong clock each cost a little. Being late
// costs nothing more, but keeps the rating from being High.
export function assess(i: Integrity, late = false): Assessment {
  let score = 100;
  const findings: Finding[] = [];
  if (i.jumps > 0) {
    score -= 100;
    findings.push("jump");
  }
  if (i.glides > 0) {
    score -= 60;
    findings.push("glide");
  }
  if (i.tooPrecise > 0) {
    score -= 60;
    findings.push("too-precise");
  }
  if (i.coarse > 0) {
    score -= i.coarse * 2 >= i.readings ? 30 : 10; // half or more of the fixes, or just a few
    findings.push("coarse");
  }
  if (i.gaps > 0) {
    score -= Math.min(30, 10 * i.gaps);
    findings.push("gaps");
  }
  if (i.clockOff) {
    score -= 30;
    findings.push("clock-off");
  }
  if (late) {
    score = Math.min(score, LATE_SCORE);
    findings.push("late");
  }
  if (i.simulated > 0) findings.push("simulated");
  score = Math.max(0, score);
  return { score, level: score >= 80 ? "high" : score >= 50 ? "medium" : "low", findings };
}

// An answer from several batches is only as good as the worst of them (of equals, the first).
export function worstOf(batches: readonly { integrity: Integrity; late?: boolean }[]): Assessment {
  return batches.map((b) => assess(b.integrity, b.late)).reduce((worst, a) => (a.score < worst.score ? a : worst));
}

export function gateFor(level: Level): Gate {
  return level === "high" ? "proceed" : level === "medium" ? "step-up" : "deny";
}

// The evidence a step-up needs: a batch whose every reading was recorded after the
// question was asked, rated HIGH. (The server also checks that it was committed after
// the question; a verifier has to take the server's word for that order.)
export function stepUpPasses(fresh: { tFrom: number; level: Level }, askedAt: number): boolean {
  return fresh.tFrom >= askedAt && fresh.level === "high";
}

// Another batch of the same phone, as the gate refers to it.
export type BatchRef = Span & { root: string; level: Level };

// What the server's gate made of an answer, kept with the question and shown to its
// verifier. An answer with several proofs is only as good as the worst of their batches.
export type Assurance = Assessment & {
  late?: string[]; // the roots of those that came late, if any did
  gate: Gate; // what that batch's rating calls for
  taintedBy: BatchRef | null; // a batch rated LOW close enough in time to deny the answer
  stepUp: BatchRef | null; // the fresh batch the phone named, if the server has it and it came after the question
  site: "seen" | "missing" | null; // whether a site code came with it; null if the zone doesn't need one
};

// The decision, from the assurance alone, so the verifier can work it out again.
export function decide(a: Assurance, askedAt: number): "proved" | "denied" {
  if (a.taintedBy || a.site === "missing") return "denied";
  if (a.gate === "proceed") return "proved";
  if (a.gate === "step-up" && a.stepUp && stepUpPasses(a.stepUp, askedAt)) return "proved";
  return "denied";
}

// Whether a low-rated batch taints evidence about this window. (It is rated by its counts alone:
// being late says nothing about the batches around it.)
export function taints(low: Span, window: Window, seconds = TAINT_SECONDS): boolean {
  return low.tFrom - seconds <= window.tEnd && low.tTo + seconds >= window.tStart;
}

// The counts as the phone signs them, on one line of the commitment message.
export function integrityLine(i: Integrity): string {
  return [
    `readings=${i.readings}`,
    `simulated=${i.simulated}`,
    `jumps=${i.jumps}`,
    `glides=${i.glides}`,
    `coarse=${i.coarse}`,
    `too-precise=${i.tooPrecise}`,
    `gaps=${i.gaps}`,
    `clock-off=${i.clockOff ? 1 : 0}`,
  ].join(" ");
}

// Counts that could have come from checkReadings: whole numbers, none larger than the
// number of readings, which is at least one and at most what a batch holds.
export function isIntegrity(value: unknown): value is Integrity {
  if (typeof value !== "object" || value === null) return false;
  const i = value as Record<string, unknown>;
  const count = (v: unknown, min = 0) => Number.isSafeInteger(v) && (v as number) >= min;
  if (!count(i.readings, 1) || (i.readings as number) > 2 ** TREE_DEPTH || typeof i.clockOff !== "boolean") return false;
  return [i.simulated, i.jumps, i.glides, i.coarse, i.tooPrecise, i.gaps].every((v) => count(v) && (v as number) <= (i.readings as number));
}
