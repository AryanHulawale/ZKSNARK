// How long the server keeps what it has about a phone, unless the phone's owner has it
// erased before that. The phone tells its owner the same numbers.

const DAY = 24 * 3600;

export const KEEP_SECONDS = {
  // The seals of a phone's batches. A phone answers from its last 24 hours, and the gate
  // looks an hour further back.
  batches: 2 * DAY,
  // Questions and their answers, with the seals they rest on, closed headcounts, and which
  // phone an entry in the log is about. Records of access have to be kept for a year.
  answers: 365 * DAY,
} as const;
