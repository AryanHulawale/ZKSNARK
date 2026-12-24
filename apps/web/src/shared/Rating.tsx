// An integrity rating as a three-step gauge with its word, in the level's ink: one bar for
// Low, two for Medium, three for High. The phone and the dashboard both use it.

import type { Level } from "#core/integrity.ts";
import { LEVEL } from "./format.ts";

const BARS: Record<Level, number> = { low: 1, medium: 2, high: 3 };

export function Rating({ level }: { level: Level }) {
  return (
    <span className={`rating ${level}`}>
      <svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <rect key={i} x={i * 5} y={8 - i * 4} width="4" height={4 + i * 4} className={i < BARS[level] ? "on" : undefined} />
        ))}
      </svg>
      {LEVEL[level]}
    </span>
  );
}
