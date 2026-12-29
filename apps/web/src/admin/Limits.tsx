// The limits QueryGuard applies on every phone, how long things are kept, and who runs this.

import type { ReactNode } from "react";
import { snapZones, within, type Draft } from "#core/draft.ts";
import { sameShape } from "#core/geo.ts";
import { ABOUT_LENGTH, fullPolicy, GRID_STEPS, POLICY_BOUNDS, type About, type Policy, type Refusals } from "#core/registry.ts";
import { Link } from "../router.tsx";
import { gridText, POLICY_NAMES } from "../shared/changes.ts";
import { Hint } from "../shared/Hint.tsx";
import { NumberField } from "../shared/NumberField.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { Card, PageHead } from "../shared/ui.tsx";

const REFUSALS = [
  ["explained", "Say why"],
  ["uniform", "Read as no proof"],
] as const;

const LATE = [
  ["refuse", "Refuse them"],
  ["take", "Take them, marked"],
] as const;

export function Limits({ draft, onChange }: { draft: Draft; onChange: (patch: Partial<Draft>) => void }) {
  const { zones } = draft;
  const policy = fullPolicy(draft.policy);
  const set = (patch: Partial<Policy>) => onChange({ policy: within({ ...policy, ...patch }) });
  const whole = (field: "minRadiusMetres" | "budget" | "narrowestMetres" | "keepDays" | "phoneDays", min: number, max: number) => (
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
      <PageHead
        title="Limits"
        actions={
          <Link className="button secondary" to="/industries">
            Fill in an industry's
          </Link>
        }
      >
        Every phone applies these itself, so a server or a verifier can't get around them.
      </PageHead>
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
        <Card title="How long things are kept" flush>
          <div className="rows">
            <Limit field="phoneDays" unit={policy.phoneDays === 1 ? "day" : "days"} text="How far back a question can reach. Where a phone was stays on that phone, and is deleted after this.">
              {whole("phoneDays", POLICY_BOUNDS.phoneDays.min, POLICY_BOUNDS.phoneDays.max)}
            </Limit>
            <Limit
              field="keepDays"
              unit="days"
              text="Who asked what, and what came of it, on the server. After this only an entry that names no phone stays in the log."
              hint="Pick the shortest time that does the job. The answers that are there already go by a new number too. A verifier can save an answer's receipt, which it then keeps itself."
            >
              {whole("keepDays", POLICY_BOUNDS.keepDays.min, POLICY_BOUNDS.keepDays.max)}
            </Limit>
          </div>
        </Card>
        <Card title="Where there is no signal" flush>
          <div className="rows">
            <Limit
              field="acceptLate"
              text={
                policy.acceptLate
                  ? `A phone that was out of touch can still prove where it was, up to ${policy.phoneDays === 1 ? "a day" : `${policy.phoneDays} days`} back. Such an answer says that it was late, and counts only with a fresh fix.`
                  : "A phone that was out of touch can prove where it was in the last 45 minutes, and nothing older."
              }
              hint="Whoever gets a phone's records long after they were made can't tell whether they were made up in the meantime. That is why late ones rate Medium at best."
            >
              <Segmented
                label={POLICY_NAMES.acceptLate}
                name="acceptLate"
                value={policy.acceptLate ? "take" : "refuse"}
                options={LATE}
                onChange={(choice) => set({ acceptLate: choice === "take" })}
              />
            </Limit>
          </div>
        </Card>
        <WhoRunsThis about={draft.about} onChange={(about) => onChange({ about })} />
      </div>
    </main>
  );
}

const NOBODY: About = { name: "", contact: "" };

// The phones' owners read this before their phone records anything, and any time after.
function WhoRunsThis({ about = NOBODY, onChange }: { about?: About; onChange: (about: About | undefined) => void }) {
  const set = (patch: Partial<About>) => {
    const { name, contact, notice } = { ...about, ...patch };
    onChange(name || contact || notice ? { name, contact, ...(notice && { notice }) } : undefined);
  };
  return (
    <Card title="Who runs this" about="Every phone shows this to its owner before it records anything.">
      <div className="field">
        <label htmlFor="about-name">Name of the organisation</label>
        <input id="about-name" type="text" autoComplete="organization" maxLength={ABOUT_LENGTH.name} value={about.name} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="about-contact">How to reach whoever answers for people's data</label>
        <input id="about-contact" type="text" placeholder="An email address or a phone number" maxLength={ABOUT_LENGTH.contact} value={about.contact} onChange={(e) => set({ contact: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="about-notice">What else they should know (optional)</label>
        <textarea
          id="about-notice"
          rows={4}
          placeholder="What it is used for, who sees the answers, and what happens if someone doesn't want it"
          maxLength={ABOUT_LENGTH.notice}
          value={about.notice ?? ""}
          onChange={(e) => set({ notice: e.target.value })}
        />
      </div>
    </Card>
  );
}

const LONG_NAMES: Partial<Record<keyof Policy, string>> = {
  refusals: "What the verifier is told",
  keepDays: "The server keeps answers for",
  phoneDays: "Phones remember where they were for",
  acceptLate: "Records that arrive late",
};

function Limit(props: { field: keyof Policy; unit?: string; text: string; hint?: string; under?: ReactNode; children: ReactNode }) {
  const { field, unit, text, hint, under, children } = props;
  const name = LONG_NAMES[field] ?? POLICY_NAMES[field];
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
