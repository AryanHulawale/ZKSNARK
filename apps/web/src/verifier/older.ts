// The dashboard asks for its newest answers every few seconds, and for older ones when
// somebody wants to see them. This puts the two together.

import type { ResultJson } from "#core/wire.ts";

// `more`: the server has older ones than the newest. Those it sent before stay. One that has
// gone from among the newest was deleted there, and goes here too.
export function joined(newest: ResultJson[], before: readonly ResultJson[] | null, more: boolean): ResultJson[] {
  if (!before || !more || newest.length === 0) return newest;
  const ids = new Set(newest.map((r) => r.queryId));
  const last = newest[newest.length - 1].issuedAt;
  const older = before.filter((r) => !ids.has(r.queryId) && r.issuedAt <= last);
  return older.length === 0 ? newest : [...newest, ...older];
}
