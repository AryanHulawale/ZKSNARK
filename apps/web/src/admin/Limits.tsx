// The limits QueryGuard applies on every phone.

import type { ReactNode } from "react";
import { snapZones, type Draft } from "#core/draft.ts";
import { sameShape } from "#core/geo.ts";
import { GRID_STEPS, POLICY_BOUNDS, type Policy, type Refusals } from "#core/registry.ts";
import { Hint } from "../shared/Hint.tsx";
import { NumberField } from "../shared/NumberField.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { Card, PageHead } from "../shared/ui.tsx";

export const POLICY_NAMES: Record<keyof Policy, string> = {
  gridStep: "Grid spacing",
  minRadiusMetres: "Smallest zone",
  budget: "Questions a day",
  narrowestMetres: "Closest placing",
  pooledMetres: "All together",
  refusals: "Refusals",
};

const METRES_PER_DEGREE = 111_000; // of latitude
export const gridText = (step: number) => `${step / 1e6}°, about ${Math.round((step / 1e6) * METRES_PER_DEGREE)} m`;

const REFUSALS = [
  ["explained", "Say why"],
  ["uniform", "Read as no proof"],
] as const;

export function Limits({ draft, onChange }: { draft: Draft; onChange: (patch: Partial<Draft>) => void }) {
  const { policy, zones } = draft;
  // The closest placing can't be wider than the smallest zone, nor the one for everybody
  // together wider than the one for each, so lowering one lowers those below it.
  const set = (patch: Partial<Policy>) => {
    const next = { ...policy, ...patch };
    next.narrowestMetres = Math.min(next.narrowestMetres, next.minRadiusMetres);
    next.pooledMetres = Math.min(next.pooledMetres, next.narrowestMetres);
    onChange({ policy: next });
  };
  const whole = (field: "minRadiusMetres" | "budget" | "narrowestMetres", min: number, max: number) => (
    <NumberField
      id={field}
      value={policy[field]}
      min={min}
      max={max}
      onTake={(typed) => {
        const value = Math.round(Math.max(min, Math.min(max, typed)));
        set({ [field]: value });
        return value;
      }}
    />
  );
  const snapped = snapZones(zones, policy.gridStep);
  const offGrid = zones.filter((z, i) => !sameShape(z, snapped[i])).length;

  return (
    <main className="page limits">
      <PageHead title="Limits">Every phone applies these itself, so a server or a verifier can't get around them.</PageHead>
      <div className="stack">
        <Card title="What one organisation can learn" flush>
          <div className="rows">
            <Limit field="budget" unit="in 24 hours" text="Asked by one organisation to one phone. All its verifiers count together.">
              {whole("budget", POLICY_BOUNDS.budget.min, POLICY_BOUNDS.budget.max)}
            </Limit>
            <Limit
              field="narrowestMetres"
              unit="m in radius"
              text="All its answers put together never place a phone in less area than a circle this size."
              hint="Before it answers, the phone works out what the organisation would know with one more answer. If that is less than this, it refuses. It can't be wider than the smallest zone."
            >
              {whole("narrowestMetres", POLICY_BOUNDS.narrowestMetres.min, policy.minRadiusMetres)}
            </Limit>
          </div>
        </Card>
        <Card title="What several can learn if they share" flush>
          <div className="rows">
            <Limit
              field="pooledMetres"
              unit={policy.pooledMetres === 0 ? "no limit" : "m in radius"}
              text={
                policy.pooledMetres === 0
                  ? "Organisations that share their answers could place a phone closer than any one of them."
                  : "The same limit for the answers of all organisations put together. Set it to 0 for no such limit."
              }
              hint="An answer that this holds back always reads as no proof. Saying why would tell one organisation what another asked."
            >
              <NumberField
                id="pooledMetres"
                value={policy.pooledMetres}
                min={0}
                max={policy.narrowestMetres}
                onTake={(typed) => {
                  const value = typed < 1 ? 0 : Math.round(Math.max(POLICY_BOUNDS.pooledMetres.min, Math.min(policy.narrowestMetres, typed)));
                  set({ pooledMetres: value });
                  return value;
                }}
              />
            </Limit>
          </div>
        </Card>
        <Card title="Zones" flush>
          <div className="rows">
            <Limit field="minRadiusMetres" unit="m in radius" text="No zone can be smaller than this.">
              {whole("minRadiusMetres", POLICY_BOUNDS.minRadiusMetres.min, POLICY_BOUNDS.minRadiusMetres.max)}
            </Limit>
            <Limit
              field="gridStep"
              text="Zones are centred, or have their corners, where grid lines cross, so nobody can move one a little at a time to find a phone."
              under={
                offGrid > 0 && (
                  <button className="button secondary compact" onClick={() => onChange({ zones: snapped })}>
                    Move {offGrid === 1 ? "the zone" : `the ${offGrid} zones`} between crossings onto this grid
                  </button>
                )
              }
            >
              <select id="gridStep" value={policy.gridStep} onChange={(e) => set({ gridStep: Number(e.target.value) })}>
                {GRID_STEPS.map((step) => (
                  <option key={step} value={step}>
                    {gridText(step)}
                  </option>
                ))}
              </select>
            </Limit>
          </div>
        </Card>
        <Card title="When a phone refuses" flush>
          <div className="rows">
            <Limit
              field="refusals"
              text={
                policy.refusals === "uniform"
                  ? "A refusal looks the same as a phone that wasn't there. A verifier could still work out that a limit was reached, from these rules and its own questions."
                  : "The verifier learns which limit a question ran into. That says nothing about where the phone was."
              }
            >
              <Segmented label={POLICY_NAMES.refusals} name="refusals" value={policy.refusals} options={REFUSALS} onChange={(refusals: Refusals) => set({ refusals })} />
            </Limit>
          </div>
        </Card>
      </div>
    </main>
  );
}

function Limit(props: { field: keyof Policy; unit?: string; text: string; hint?: string; under?: ReactNode; children: ReactNode }) {
  const { field, unit, text, hint, under, children } = props;
  const name = field === "refusals" ? "What the verifier is told" : POLICY_NAMES[field];
  return (
    <div className="limit setting">
      <div>
        <span className="limit-name">
          <label htmlFor={field}>{name}</label>
          {hint && <Hint about={name}>{hint}</Hint>}
        </span>
        <p>{text}</p>
        {under}
      </div>
      <div className="limit-value">
        {children}
        {unit && <span className="quiet small">{unit}</span>}
      </div>
    </div>
  );
}
