// Attendance: the same question to many phones at once, and a sheet of who proved it.

import { useMemo, useState, type FormEvent } from "react";
import { keepingFor } from "#core/keeping.ts";
import { zonesCovering, type RegisteredZone, type SignedRegistry } from "#core/registry.ts";
import { needsCode } from "#core/siteCode.ts";
import type { AccountJson, PhonesJson } from "#core/wire.ts";
import { dayClock, plural } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { Card, Empty } from "../shared/ui.tsx";
import { useBetween, type Desk } from "./desk.ts";
import { HowField, partsFor, PurposeField, TOO_SHORT, useChoice, useWho, WhoField, ZoneSelect, type How } from "./fields.tsx";
import { dayOf, plannedRound } from "./plan.ts";
import { whoIsOn } from "./rounds.ts";
import { RoundSheet, type Answers } from "./RoundSheet.tsx";
import { whoText } from "./sheet.ts";
import { TimeField } from "./TimeField.tsx";
import { windowOf, type Times } from "./times.ts";
import { ZoneMap } from "./ZoneMap.tsx";

const DAYS = 8; // whose sheets are here; older ones are in the schedule
const DAY = 86_400;

export type DeskTools = Omit<Answers, "zones"> & { me: AccountJson; registry: SignedRegistry | null; phones: PhonesJson; desk: Desk; mayAsk: boolean };

export function Attendance({ me, registry, phones, desk, mayAsk, results, checks }: DeskTools) {
  const today = dayOf(serverNow());
  const kept = useBetween(desk.rounds, today.from - DAYS * DAY, today.to + DAY);
  const taken = useMemo(() => (kept ?? []).filter((r) => r.takenAt !== null).sort((a, b) => b.takenAt! - a.takenAt!), [kept]);
  const [roundId, setRoundId] = useChoice(taken.map((r) => r.id));
  const round = taken.find((r) => r.id === roundId);
  return (
    <div className="work">
      <RoundForm me={me} registry={registry} phones={phones} desk={desk} mayAsk={mayAsk} onRound={setRoundId} />
      {round ? (
        <RoundSheet
          key={round.id}
          round={round}
          desk={desk}
          mayAsk={mayAsk}
          results={results}
          checks={checks}
          zones={registry?.zones ?? []}
          choice={
            taken.length > 1 && (
              <select className="which-sheet" aria-label="Sheet" value={roundId} onChange={(e) => setRoundId(e.target.value)}>
                {taken.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.zoneName}, {dayClock(r.tEnd)}
                    {r.who && `, ${whoText(r)}`}
                  </option>
                ))}
              </select>
            )
          }
        />
      ) : (
        <Card>
          <Empty icon="verified" title={kept === null ? "Looking for your sheets" : "No attendance taken yet"}>
            Choose a zone and a time, and ask every phone at once. The sheet shows up here.
          </Empty>
        </Card>
      )}
    </div>
  );
}

function RoundForm(props: Pick<DeskTools, "me" | "registry" | "phones" | "desk" | "mayAsk"> & { onRound: (id: string) => void }) {
  const { me, registry, phones, desk, mayAsk, onRound } = props;
  const { people, rounds } = desk;
  const zones = useMemo<RegisteredZone[]>(() => registry?.zones ?? [], [registry]);
  const purposes = registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes ?? [];
  const back = keepingFor(registry?.policy).phone;
  const [whom, who, setWho] = useWho(people);
  const [zoneId, setZoneId] = useChoice(zones.map((z) => z.zoneId));
  const [purpose, setPurpose] = useChoice(purposes);
  const [times, setTimes] = useState<Times>({ span: "15", from: "", to: "" });
  const [how, setHow] = useState<How>({ how: "moment", wanted: 4 });
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zone = zones.find((z) => z.zoneId === zoneId) ?? null;
  const parts = partsFor(how, windowOf(times, serverNow()));

  const lines = useMemo(() => whoIsOn(who, { people, allowed: new Set(phones.devices.map((d) => d.deviceId)) }), [whom, people, phones.devices]);
  const ready = lines.filter((l) => l.deviceId).length;
  const without = lines.length - ready;

  async function take(event: FormEvent) {
    event.preventDefault();
    if (!zone) return;
    const time = windowOf(times, serverNow(), back);
    if (typeof time === "string") return setError(time);
    if (how.how === "throughout" && parts === 1) return setError(TOO_SHORT);
    setError(null);
    setAsking(true);
    const round = plannedRound({ zone, purpose, parts, who }, time);
    onRound(round.id);
    try {
      await rounds.take(round);
    } catch (e) {
      setError(`${describe(e)} Those who weren't asked yet are asked as soon as it works again.`);
    } finally {
      setAsking(false);
    }
  }

  return (
    <form className="card work-form" onSubmit={take} aria-label="Take attendance">
      {people.length > 0 && <WhoField people={people} value={whom} onChange={setWho} />}
      <PurposeField purposes={purposes} value={purpose} onChange={setPurpose} />
      <div className="field">
        <span className="field-label">Where</span>
        {zones.length > 0 ? <ZoneSelect zones={zones} value={zoneId} onChange={setZoneId} /> : <p className="quiet small">There are no registered zones yet.</p>}
        <ZoneMap
          small
          zones={zones}
          about={zone}
          focus={null}
          onPick={(lat, lon) => {
            const under = zonesCovering({ zones }, { lat, lon, radiusMetres: 0 })[0];
            if (under) setZoneId(under.zoneId);
          }}
        />
        {zone && needsCode(zone, { side: "inside" }) && (
          <p className="quiet small">It has a site screen: a proof counts only if the phone scanned the code there during that time.</p>
        )}
      </div>
      <TimeField times={times} back={back} onChange={setTimes} />
      <HowField value={how} time={windowOf(times, serverNow())} onChange={setHow} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button wide" type="submit" disabled={!mayAsk || !zone || !purpose || ready === 0 || asking}>
        {asking && <span className="spinner" />}
        {asking ? "Asking" : ready === 0 ? "No phone lets you ask yet" : `Ask ${plural(ready, "phone")}`}
      </button>
      <p className="quiet small">
        It uses one of {me.organisation}'s questions about each phone.
        {ready > 0 && without > 0 && ` ${plural(without, "person has", "people have")} no phone that lets you ask, and can be marked by hand.`}
      </p>
    </form>
  );
}
