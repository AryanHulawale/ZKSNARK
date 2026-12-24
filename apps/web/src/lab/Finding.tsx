// How the lab says what it found: a heading that says it, how the report's claim fared, the
// claim itself, and the evidence on a panel. Every number comes from the results files, so a
// new run changes the text too.

import type { ReactNode } from "react";
import { Badge } from "../shared/ui.tsx";
import type { Range } from "./charts.tsx";
import { CLAIMS, type Claim } from "./claims.ts";
import { long } from "./scale.ts";

export function Finding(props: { id?: string; title: string; claim?: Claim; children: ReactNode }) {
  const claim = props.claim && CLAIMS[props.claim];
  return (
    <section className="finding" id={props.id}>
      <h2>{props.title}</h2>
      {claim && (
        <p className="claim">
          <Badge tone={claim.tone} icon={claim.icon}>
            {claim.verdict}
          </Badge>
          The report's {props.claim}: “{claim.words}”
        </p>
      )}
      {props.children}
    </section>
  );
}

export function Exhibit(props: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <figure className="card exhibit">
      <h3>{props.title}</h3>
      {props.children}
      <figcaption>{props.note}</figcaption>
    </figure>
  );
}

export const steps = (count: number) => Array.from({ length: count + 1 }, (_, i) => i);

// A median, and the middle 80% beside it.
export const spread = (r: Range, i: number) => (
  <>
    {long(r.median[i])} <span className="quiet">({long(r.low[i])} to {long(r.high[i])})</span>
  </>
);
