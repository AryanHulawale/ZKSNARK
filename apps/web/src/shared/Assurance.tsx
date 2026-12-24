// How far the evidence behind a proof can be trusted, and what the gate did about it.

import type { ResultJson } from "#core/wire.ts";
import { gateText } from "./answerText.ts";
import { findingsText } from "./format.ts";
import { Rating } from "./Rating.tsx";

export function Assurance({ result }: { result: ResultJson }) {
  const a = result.assurance!;
  const gate = gateText(a, result.issuedAt);
  return (
    <span className="assurance">
      <span>
        <Rating level={a.level} /> <span className="numbers small quiet">{a.score} of 100</span>
      </span>
      {a.findings.length > 0 && <span className="small">Found {findingsText(a.findings)}.</span>}
      {gate && <span className="small">{gate}</span>}
      {a.site === "seen" && <span className="small">With a code scanned on the site's screen.</span>}
      {a.site === "missing" && <span className="small">This zone counts only with a code from its screen, and none came.</span>}
    </span>
  );
}
