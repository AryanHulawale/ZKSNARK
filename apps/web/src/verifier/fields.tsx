// Choices the dashboard's forms share. What there is to choose from comes from the phones and
// the signed rules, and can change while a form is open.

import { useId, useState } from "react";
import { MAX_PARTS, partsFit, type Window } from "#core/protocol.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { duration, sizeText } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { Slider } from "../shared/Slider.tsx";
import { byName, groupsOf, type Person } from "./people.ts";
import type { Who } from "./sheet.ts";

// The first one until another is picked, and again if that one goes away.
export function useChoice(options: readonly string[]): [string, (option: string) => void] {
  const [picked, pick] = useState("");
  return [options.includes(picked) ? picked : (options[0] ?? ""), pick];
}

export function PurposeField({ purposes, value, onChange }: { purposes: readonly string[]; value: string; onChange: (purpose: string) => void }) {
  const id = useId();
  if (purposes.length === 0) return null;
  return (
    <div className="field">
      <label htmlFor={id}>What for</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {purposes.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </select>
    </div>
  );
}

// ---------------- everybody, a group, or one person ----------------

const GROUP = "group ";
const PERSON = "person ";

export function useWho(people: readonly Person[]): [value: string, who: Who | undefined, choose: (value: string) => void] {
  const [value, choose] = useChoice(["", ...groupsOf(people).map((g) => GROUP + g), ...people.map((p) => PERSON + p.id)]);
  const person = value.startsWith(PERSON) ? people.find((p) => PERSON + p.id === value) : undefined;
  const who = person ? { personId: person.id, name: person.name } : value ? { group: value.slice(GROUP.length) } : undefined;
  return [value, who, choose];
}

export function WhoField({ people, value, onChange }: { people: readonly Person[]; value: string; onChange: (value: string) => void }) {
  const id = useId();
  const groups = groupsOf(people);
  return (
    <div className="field">
      <label htmlFor={id}>Who</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Everybody</option>
        {groups.length > 0 && (
          <optgroup label="A group">
            {groups.map((g) => (
              <option key={g} value={GROUP + g}>
                {g}
              </option>
            ))}
          </optgroup>
        )}
        {people.length > 0 && (
          <optgroup label="One person">
            {[...people].sort(byName).map((p) => (
              <option key={p.id} value={PERSON + p.id}>
                {[p.name, p.number].filter(Boolean).join(", ")}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );
}

// ---------------- at some moment, or throughout ----------------

const HOW = [
  ["moment", "At some moment"],
  ["throughout", "Throughout"],
] as const;
export type How = { how: (typeof HOW)[number][0]; wanted: number }; // stretches, if the time is long enough for them

export const TOO_SHORT = "That time is too short to check throughout. Choose at least two minutes.";

const mostParts = (time: Window | string) => {
  let most = 1;
  while (typeof time !== "string" && most < MAX_PARTS && partsFit(time, most + 1)) most += 1;
  return most;
};

// How many stretches the time is cut into. One is all of it, or too short a time to cut.
export const partsFor = ({ how, wanted }: How, time: Window | string) => (how === "moment" ? 1 : Math.min(wanted, mostParts(time)));

export function HowField({ value, time, onChange }: { value: How; time: Window | string; onChange: (value: How) => void }) {
  const parts = partsFor(value, time);
  const most = mostParts(time);
  return (
    <div className="field">
      <span className="field-label">
        For how much of it{" "}
        <Hint about="how much of the time">
          Throughout cuts the time into stretches, and the phone proves that it was there at some moment in each of them.
        </Hint>
      </span>
      <Segmented label="For how much of that time" name="how" full value={value.how} options={HOW} onChange={(how) => onChange({ ...value, how })} />
      {value.how === "throughout" &&
        (typeof time === "string" || most === 1 ? (
          <p className="quiet small">{TOO_SHORT}</p>
        ) : (
          <label className="slider">
            <span>
              {parts} stretches of {duration((time.tEnd - time.tStart + 1) / parts)}
            </span>
            <Slider min={2} max={most} value={parts} onChange={(wanted) => onChange({ ...value, wanted })} />
          </label>
        ))}
    </div>
  );
}

export function ZoneSelect({ zones, value, onChange }: { zones: readonly RegisteredZone[]; value: string; onChange: (zoneId: string) => void }) {
  return (
    <select aria-label="Registered zone" value={value} onChange={(e) => onChange(e.target.value)}>
      {zones.map((z) => (
        <option key={z.zoneId} value={z.zoneId}>
          {z.name}, {sizeText(z)}
        </option>
      ))}
    </select>
  );
}
