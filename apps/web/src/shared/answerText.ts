// What an answer says, in words.

import type { Shape } from "#core/geo.ts";
import { stepUpPasses } from "#core/integrity.ts";
import { effectiveWindow } from "#core/protocol.ts";
import { zoneOf, type RegisteredZone } from "#core/registry.ts";
import type { Assurance, QueryState, ResultJson } from "#core/wire.ts";
import { areaText, clock, LEVEL, momentsText, spanText } from "./format.ts";
import type { IconName } from "./icons.ts";
import type { Tone } from "./tone.ts";

// How a question stands, as a badge.
export const STATE: Record<QueryState, { word: string; tone: Tone; icon: IconName }> = {
  waiting: { word: "Waiting", tone: "wait", icon: "clock" },
  proved: { word: "Proved", tone: "good", icon: "check" },
  denied: { word: "Denied", tone: "bad", icon: "denied" },
  refused: { word: "Refused", tone: "plain", icon: "lock" },
  "no-proof": { word: "No proof", tone: "plain", icon: "hidden" },
};

// An area's name in the signed rules, if they have it. A question and a proof hold only
// numbers, so a name from anywhere else would be the server's word for the place.
export const nameOf = (zones: RegisteredZone[], area: Shape) => zoneOf({ zones }, area)?.name;

// What the proofs show, with the times they are really about: a batch may cover less than
// the time asked about.
export function provedText(result: ResultJson, zones: RegisteredZone[]): string {
  const { proofs, side, parts } = result;
  const place = nameOf(zones, result.answeredZone!) ?? areaText(result.answeredZone!);
  if (parts > 1) return `${side} ${place}, ${momentsText(result)}`;
  const batch = result.evidence!.commitments.find((c) => c.root === proofs![0].root)!;
  const { tStart, tEnd } = effectiveWindow(result, batch)!;
  return `${side} ${place}, ${tStart === tEnd ? `at ${clock(tStart)}` : momentsText({ parts: 1, tStart, tEnd })}`;
}

// Why a proof that holds still doesn't count.
export function whyDenied(a: Assurance, askedAt: number): string {
  if (a.gate === "deny") return "the readings behind it were rated Low";
  if (a.taintedBy) return "other readings from within an hour of it were rated Low";
  if (a.gate === "step-up" && !(a.stepUp && stepUpPasses(a.stepUp, askedAt))) return "the readings behind it were rated Medium, and no good fresh fix backed them up";
  return "it had no code from the screen that this zone needs";
}

// What the gate made of the evidence, when the rating alone doesn't say it.
export function gateText(a: Assurance, askedAt: number): string | null {
  if (a.taintedBy) {
    return `Another batch, ${spanText(a.taintedBy)}, rated Low: within an hour of this proof, so it's denied.`;
  }
  if (a.gate !== "step-up") return null;
  if (!a.stepUp) return "Needed a fresh fix sent after the question. None came.";
  return a.stepUp.level === "high" && a.stepUp.tFrom >= askedAt
    ? `Backed by a fresh fix at ${clock(a.stepUp.tFrom)}, rated High.`
    : `The fresh fix at ${clock(a.stepUp.tFrom)} rated ${LEVEL[a.stepUp.level]}, not High.`;
}
