// The time a question is about: the last few minutes, or times typed in.

import type { Window } from "#core/protocol.ts";
import { Segmented } from "../shared/Segmented.tsx";

const SPANS = [
  ["5", "5 min"],
  ["15", "15 min"],
  ["60", "1 hour"],
  ["custom", "Other"],
] as const;

export type Times = { span: (typeof SPANS)[number][0]; from: string; to: string };

// The seconds it covers, or what's wrong with it.
export function windowOf({ span, from, to }: Times, now: number): Window | string {
  if (span !== "custom") return { tStart: now - Number(span) * 60 + 1, tEnd: now };
  const [tStart, tEnd] = [from, to].map((typed) => Math.floor(new Date(typed).getTime() / 1000));
  if (!Number.isFinite(tStart) || !Number.isFinite(tEnd)) return "Choose both a start and an end time.";
  return tStart > tEnd ? "The start time is after the end time." : { tStart, tEnd };
}

export function TimeField({ times, onChange }: { times: Times; onChange: (times: Times) => void }) {
  return (
    <div className="field">
      <span className="field-label">{times.span === "custom" ? "Between" : "In the last"}</span>
      <Segmented label="When" name="span" full value={times.span} options={SPANS} onChange={(span) => onChange({ ...times, span })} />
      {times.span === "custom" && (
        <div className="custom-times">
          <label>
            From
            <input type="datetime-local" step={1} value={times.from} onChange={(e) => onChange({ ...times, from: e.target.value })} />
          </label>
          <label>
            To
            <input type="datetime-local" step={1} value={times.to} onChange={(e) => onChange({ ...times, to: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  );
}
