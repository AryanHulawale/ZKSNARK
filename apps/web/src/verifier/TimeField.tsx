// Choosing the time a question is about (times.ts).

import { lasting } from "../shared/format.ts";
import { Segmented } from "../shared/Segmented.tsx";
import { SPANS, type Times } from "./times.ts";

export function TimeField({ times, back, onChange }: { times: Times; back?: number; onChange: (times: Times) => void }) {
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
      {times.span === "custom" && back !== undefined && <p className="quiet small">Phones can answer for the last {lasting(back)}.</p>}
    </div>
  );
}
