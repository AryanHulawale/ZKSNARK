// What the checks on this phone make of its readings, and what that does to its answers.

import { assess, CHECKS, TAINT_SECONDS } from "#core/integrity.ts";
import type { Span } from "#core/protocol.ts";
import { clock, findingsText, plural, spanText } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { Rating } from "../shared/Rating.tsx";
import { Card } from "../shared/ui.tsx";
import type { Snapshot } from "./engine.ts";

// The times any proof is denied for: an hour either side of each LOW batch, merged where
// they overlap.
function deniedTimes(low: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const b of low) {
    const range = { tFrom: b.tFrom - TAINT_SECONDS, tTo: b.tTo + TAINT_SECONDS };
    const last = merged[merged.length - 1];
    if (last && range.tFrom <= last.tTo) last.tTo = Math.max(last.tTo, range.tTo);
    else merged.push(range);
  }
  return merged;
}

export function Integrity({ s }: { s: Snapshot }) {
  const rating = s.lastSeal && assess(s.lastSeal.integrity, s.lastSeal.late);
  const low = s.lowBatches;
  const latest = low[low.length - 1];
  const skew = s.clockSkew;
  return (
    <Card
      title={
        <>
          The phone's own checks{" "}
          <Hint about="these checks">
            Each batch is checked on this phone as it's sealed: for jumps faster than any road speed, moves while the phone lay still, coarse fixes, fixes
            claiming better than 1 m, gaps in recording, and the clock. Only the counts are sent, signed with the seal. On the web the server has to take them as
            this app sends them: a changed copy of the app could send clean ones.
          </Hint>
        </>
      }
    >
      <dl className="facts stacked">
        <div>
          <dt>Latest batch</dt>
          <dd>
            {rating ? (
              <>
                <Rating level={rating.level} />, <span className="numbers">{rating.score}</span> of 100
                {rating.findings.length > 0 && <>: {findingsText(rating.findings)}</>}.{" "}
                {rating.level === "medium" && "A proof from it needs a fresh fix first."}
                {rating.level === "low" && "A proof from it is denied."}
              </>
            ) : (
              "Nothing sealed yet."
            )}
          </dd>
        </div>
        <div>
          <dt>Low batches</dt>
          <dd>
            {latest ? (
              <>
                {low.length === 1 ? "The batch" : `${low.length} batches rated Low, the latest`} <span className="numbers">{spanText(latest)}</span>
                {low.length === 1 && " rated Low"}. A proof about any time{" "}
                {deniedTimes(low).map((r, i) => (
                  <span key={r.tFrom}>
                    {i > 0 && ", or "}from <span className="numbers">{clock(r.tFrom)}</span> to <span className="numbers">{clock(r.tTo)}</span>
                  </span>
                ))}{" "}
                is denied, whichever batch it comes from.
              </>
            ) : (
              "None kept on this phone."
            )}
          </dd>
        </div>
        <div>
          <dt>Clock</dt>
          <dd>
            {skew === null
              ? "Not checked yet."
              : Math.abs(skew) > CHECKS.maxClockSkew
                ? `${Math.abs(skew)} s off the server's. Batches sealed now are marked, and rate Medium at best.`
                : "In step with the server."}
          </dd>
        </div>
        <div>
          <dt>Places</dt>
          <dd>
            {s.places === 0
              ? "None remembered yet. Once you have stayed somewhere for three minutes, this phone remembers one spot there."
              : `${plural(s.places, "place")} remembered. While you're at one, every answer is about the same spot, so many answers say no more than one.`}
          </dd>
        </div>
      </dl>
    </Card>
  );
}
