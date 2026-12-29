// A demo's two places from above, with everyone in theirs.

import type { Scene } from "./scenes.ts";
import { spotOf } from "./story.ts";
import "./plan.css";

const PLAN = { half: 100, corner: 141, outer: 283 };

export function Plan({ scene: { inner, outer, people } }: { scene: Scene }) {
  const [there, near] = [people.filter((p) => p.where === "in").length, people.filter((p) => p.where === "near").length];
  const label = `A plan of a square, ${inner.name}, in a circle, ${outer.name}: ${there} of ${people.length} people are in the square, and ${near} elsewhere in the circle`;
  return (
    <svg className="scene-plan" viewBox="-300 -300 600 600" role="img" aria-label={label}>
      <circle r={PLAN.outer} className="plan-outer" />
      <rect x={-PLAN.half} y={-PLAN.half} width={2 * PLAN.half} height={2 * PLAN.half} className="plan-room" />
      {people.map((person) => {
        const [east, north] = spotOf(person, PLAN);
        return (
          <g key={person.name} transform={`translate(${east} ${-north})`}>
            <circle r="13" className="plan-disc" />
            <text y="5" textAnchor="middle">
              {person.name[0]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
