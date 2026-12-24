// The start page's own demonstration: drag a phone about on a plan, and see all that the
// verifier would get.

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "../shared/Icon.tsx";
import { describe } from "../shared/http.ts";
import { Badge } from "../shared/ui.tsx";
import type { Made } from "./realProof.ts";
import { HALL, HALL_AT, inHall, keptOn, placeAt, PLAN, type Spot } from "./plan.ts";

const STEP = 10; // m, for the arrow keys
const ARROWS: Record<string, Spot> = { ArrowLeft: { x: -STEP, y: 0 }, ArrowRight: { x: STEP, y: 0 }, ArrowUp: { x: 0, y: -STEP }, ArrowDown: { x: 0, y: STEP } };

type Proof = { state: "none" | "making" } | { state: "made"; made: Made } | { state: "failed"; problem: string };

export function TryIt() {
  const [spot, setSpot] = useState<Spot>({ x: 318, y: 206 });
  const [proof, setProof] = useState<Proof>({ state: "none" });
  const inside = inHall(spot);
  const { lat, lon } = placeAt(spot);

  function move(next: Spot) {
    setSpot(keptOn(next));
    if (proof.state !== "making") setProof({ state: "none" });
  }

  async function make() {
    setProof({ state: "making" });
    try {
      const { realProof } = await import("./realProof.ts");
      setProof({ state: "made", made: await realProof(spot) });
    } catch (e) {
      setProof({ state: "failed", problem: describe(e) });
    }
  }

  return (
    <section className="try" aria-label="Try it">
      <div className="try-phone">
        <p className="try-head">
          <strong>On the phone</strong>
          <span className="id numbers">
            {lat.toFixed(6)}, {lon.toFixed(6)}
          </span>
        </p>
        <Plan spot={spot} inside={inside} onMove={move} />
      </div>
      <div className="try-gets" aria-live="polite">
        <p className="try-head">
          <strong>What the verifier gets</strong>
          {inside ? (
            <Badge tone="good" icon="check">
              Proved
            </Badge>
          ) : (
            <Badge icon="minus">No proof</Badge>
          )}
        </p>
        <p>
          {inside
            ? "The phone was in the exam hall at some moment in the last 15 minutes. The proof doesn't say when, or where in the hall."
            : "The phone doesn't prove it was in the exam hall. The verifier isn't told where it was instead."}
        </p>
        {inside && proof.state === "made" ? (
          <ProofMade made={proof.made} />
        ) : (
          <div className="actions">
            <button className="button secondary compact" disabled={!inside || proof.state === "making"} onClick={() => void make()}>
              {proof.state === "making" && <span className="spinner" />}
              {proof.state === "making" ? "Making it in this browser" : "Make the real proof"}
            </button>
            {!inside && <span className="quiet small">There is none to make from there.</span>}
            {proof.state === "failed" && (
              <span className="error small" role="alert">
                {proof.problem}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ProofMade({ made }: { made: Made }) {
  return (
    <details className="more try-proof">
      <summary>
        Made in {made.seconds.toFixed(1)} s and checked in {Math.ceil(made.checkMs)} ms
        <Icon name="chevron" size={16} />
      </summary>
      <pre tabIndex={0}>{made.text}</pre>
    </details>
  );
}

function Plan({ spot, inside, onMove }: { spot: Spot; inside: boolean; onMove: (spot: Spot) => void }) {
  const svg = useRef<SVGSVGElement>(null);

  const at = (event: PointerEvent): Spot => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x, y };
  };
  const drag = (event: PointerEvent<SVGGElement>) => event.currentTarget.hasPointerCapture(event.pointerId) && onMove(at(event));

  function onKey(event: KeyboardEvent) {
    const by = ARROWS[event.key];
    if (!by) return;
    event.preventDefault();
    onMove({ x: spot.x + by.x, y: spot.y + by.y });
  }

  return (
    <svg ref={svg} className="plan" viewBox={`0 0 ${PLAN.width} ${PLAN.height}`} onPointerDown={(e) => onMove(at(e))}>
      <Streets />
      <circle className="plan-zone" cx={HALL_AT.x} cy={HALL_AT.y} r={HALL.radiusMetres} />
      <path className="plan-hall" d="M300 138h64v-14h38v60h-26v26h-76z" />
      <text className="plan-name" x={HALL_AT.x} y={HALL_AT.y - HALL.radiusMetres - 9} textAnchor="middle">
        Exam hall
      </text>
      <g
        className="plan-phone"
        role="slider"
        tabIndex={0}
        aria-label="Where the phone is. Move it with the arrow keys"
        aria-valuemin={0}
        aria-valuemax={PLAN.width}
        aria-valuenow={Math.round(spot.x)}
        aria-valuetext={inside ? "In the exam hall" : "Outside the exam hall"}
        transform={`translate(${spot.x} ${spot.y})`}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={drag}
        onKeyDown={onKey}
      >
        <circle className="plan-reach" r="26" />
        <rect className="plan-device" x="-9" y="-15" width="18" height="30" rx="4" />
        <path className="plan-screen" d="M-3 10.5h6" />
      </g>
    </svg>
  );
}

// Blocks of houses between the streets, a park, and the railway.
const BLOCKS =
  "M-10-10h96v84h-96zM104-10h128v62l-128 22zM250-10h112v40l-112 19zM380-10h110v36h-110zM508-10h102v58h-102z" +
  "M-10 92h96v104h-96zM104 92l108-18v122h-108zM508 66h102v112h-102z" +
  "M-10 214h96v126h-96zM104 214h108v126h-108zM230 286h86v54h-86zM334 286h138v54h-138zM490 286h120v54h-120zM508 196h102v72h-102z";
const HOUSES =
  "M8 8h30v26h-30zM46 8h28v52h-28zM8 42h30v20h-30zM116 6h34v34l-34 6zM160 6h26v26l-26 5zM196 6h26v20l-26 5zM262 6h40v18l-40 7zM312 6h38v9l-38 7zM392 6h36v20h-36zM438 6h40v20h-40zM520 6h36v30h-36zM564 6h40v30h-40z" +
  "M8 104h26v34h-26zM42 104h32v20h-32zM42 132h32v52h-32zM8 146h26v38h-26zM116 102l30-5v40h-30zM156 95l44-8v32h-44zM116 146h30v38h-30zM156 128h44v56h-44zM520 78h34v40h-34zM562 78h40v26h-40zM562 112h40v54h-40zM520 126h34v40h-34z" +
  "M8 226h30v44h-30zM46 226h28v26h-28zM46 260h28v64h-28zM8 278h30v46h-30zM242 296h62v28h-62zM346 296h44v28h-44zM398 296h62v28h-62zM502 296h44v28h-44zM554 296h48v28h-48zM520 206h34v50h-34zM562 206h40v50h-40z";

function Streets() {
  return (
    <g aria-hidden="true">
      <path className="plan-block" d={BLOCKS} />
      <path className="plan-house" d={HOUSES} />
      <rect className="plan-park" x="104" y="214" width="108" height="126" />
      <path className="plan-path" d="M104 236c40 6 60 30 60 104M212 262c-30 0-46 12-52 24" />
    </g>
  );
}
