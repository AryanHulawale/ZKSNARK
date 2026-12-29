// How long the phone and the server keep things. The authorizer's rules say so, and the phone
// tells its owner the same numbers. Whatever the server has about a phone goes earlier if the
// owner has it erased.

import { DEFAULT_POLICY, fullPolicy, type Policy } from "./registry.ts";

const DAY = 24 * 3600;

export type Keeping = {
  phone: number; // s: a phone's own readings, after they were taken: what it can answer from
  batches: number; // s: the seals of its batches, after the server got them
  // Questions and their answers, with the seals they rest on, closed headcounts, and which
  // phone an entry in the log is about.
  answers: number; // s
};

export function keepingFor(policy: Pick<Policy, "keepDays" | "phoneDays"> = {}): Keeping {
  const { keepDays, phoneDays } = fullPolicy({ ...DEFAULT_POLICY, ...policy });
  // The server keeps the seals a day longer than the phone, as the gate looks an hour further
  // back than the time asked about.
  return { phone: phoneDays * DAY, batches: (phoneDays + 1) * DAY, answers: keepDays * DAY };
}
