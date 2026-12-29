// The time a question is about: the last few minutes, or times typed in.

import type { Window } from "#core/protocol.ts";
import { lasting } from "../shared/format.ts";

export const SPANS = [
  ["5", "5 min"],
  ["15", "15 min"],
  ["60", "1 hour"],
  ["custom", "Other"],
] as const;

export type Times = { span: (typeof SPANS)[number][0]; from: string; to: string };

// The seconds it covers, or what's wrong with it. `back` is how long phones remember.
export function windowOf({ span, from, to }: Times, now: number, back = Number.POSITIVE_INFINITY): Window | string {
  if (span !== "custom") return { tStart: now - Number(span) * 60 + 1, tEnd: now };
  const [tStart, tEnd] = [from, to].map((typed) => Math.floor(new Date(typed).getTime() / 1000));
  if (!Number.isFinite(tStart) || !Number.isFinite(tEnd)) return "Choose both a start and an end time.";
  if (tStart > tEnd) return "The start time is after the end time.";
  return tEnd <= now - back ? `Phones forget their readings after ${lasting(back)}, so none can prove anything about that time.` : { tStart, tEnd };
}
