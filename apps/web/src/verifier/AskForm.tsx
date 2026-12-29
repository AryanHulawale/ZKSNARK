// A question to a phone: which phone, what for, where and when. The place can be a
// registered zone, or a circle of the verifier's own, which phones answer for the smallest
// zone around it.

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { bareShape, type Shape } from "#core/geo.ts";
import { keepingFor } from "#core/keeping.ts";
import type { Side } from "#core/protocol.ts";
import { zonesCovering, type RegisteredZone, type SignedRegistry } from "#core/registry.ts";
import { needsCode } from "#core/siteCode.ts";
import { RADIUS_METRES, type AccountJson, type PhonesJson, type ResultJson } from "#core/wire.ts";
import { Link } from "../router.tsx";
import { coords, dayClock, metres, reasonText, shortId, sizeText } from "../shared/format.ts";
import { api, describe } from "../shared/http.ts";
import { Segmented } from "../shared/Segmented.tsx";
import { Slider } from "../shared/Slider.tsx";
import { serverNow } from "../shared/time.ts";
import { Meter } from "../shared/ui.tsx";
import { HowField, partsFor, PurposeField, TOO_SHORT, useChoice, ZoneSelect, type How } from "./fields.tsx";
import type { Names } from "./people.ts";
import { signedQuestion } from "./signer.ts";
import { TimeField } from "./TimeField.tsx";
import { windowOf, type Times } from "./times.ts";
import { ZoneMap, type Focus } from "./ZoneMap.tsx";

const WHERE = [
  ["zone", "Registered zone"],
  ["circle", "Own circle"],
] as const;
const SIDE = [
  ["inside", "Inside"],
  ["outside", "Outside"],
] as const satisfies readonly (readonly [Side, string])[];

export function AskForm(props: {
  token: string;
  me: AccountJson;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  phones: PhonesJson;
  names: Names;
  mayAsk: boolean;
  focus: Focus | null;
  onAsked: (result: ResultJson) => void;
  onSignOut: () => void;
  children: ReactNode; // the answers, under the map
}) {
  const { token, me, keys, registry, phones, names, mayAsk, focus, onAsked, onSignOut, children } = props;
  const { budget, devices } = phones;
  const zones = useMemo<RegisteredZone[]>(() => registry?.zones ?? [], [registry]);
  const purposes = useMemo<string[]>(() => registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes ?? [], [registry, me.verifierId]);
  const [deviceId, setDeviceId] = useChoice(devices.map((d) => d.deviceId));
  const [purpose, setPurpose] = useChoice(purposes);
  const [where, setWhere] = useState<(typeof WHERE)[number][0]>("zone");
  const [zoneId, setZoneId] = useChoice(zones.map((z) => z.zoneId));
  const [centre, setCentre] = useState<{ lat: number; lon: number } | null>(null);
  const [radius, setRadius] = useState(100);
  const [side, setSide] = useState<Side>("inside");
  const [times, setTimes] = useState<Times>({ span: "15", from: "", to: "" });
  const [how, setHow] = useState<How>({ how: "moment", wanted: 4 });
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const zone = zones.find((z) => z.zoneId === zoneId);
  const about: Shape | null = where === "circle" ? centre && { ...centre, radiusMetres: radius } : (zone ?? null);
  const phone = devices.find((d) => d.deviceId === deviceId);
  const usedUp = phone !== undefined && phone.nextAt !== null;
  const back = keepingFor(registry?.policy).phone;

  const time = windowOf(times, serverNow());
  const parts = partsFor(how, time);

  function pick(lat: number, lon: number) {
    if (where === "circle") return setCentre({ lat, lon });
    const under = zonesCovering({ zones }, { lat, lon, radiusMetres: 0 })[0];
    if (under) setZoneId(under.zoneId);
  }

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!deviceId || !about || !keys) return;
    const asked = windowOf(times, serverNow(), back);
    if (typeof asked === "string") return setError(asked);
    if (how.how === "throughout" && parts === 1) return setError(TOO_SHORT);
    setAsking(true);
    setError(null);
    try {
      const body = await signedQuestion(keys, { verifierId: me.verifierId, deviceId, zone: bareShape(about), side, parts, purpose, ...asked });
      const reply = await api<ResultJson & { reason?: string; message?: string }>("POST", "/api/queries", { headers: { authorization: `Bearer ${token}` }, body });
      if (reply.status === 201) onAsked(reply.body);
      else if (reply.status === 401) onSignOut();
      else setError(reply.body?.message ?? `The question wasn't sent: ${reasonText(reply.body?.reason)}.`);
    } catch (e) {
      setError(describe(e));
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="work">
      <form className="card work-form" onSubmit={ask} aria-label="A question to a phone">
        <div className="field">
          <label htmlFor="phone">Phone</label>
          {devices.length === 0 ? (
            <p className="quiet small">
              No phone lets you ask right now. <Link to="/verifier/people">Invite people</Link>, or have them allow {me.name} in the phone app.
            </p>
          ) : (
            <select id="phone" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {names[d.deviceId] || `${shortId(d.deviceId)}, allowed since ${dayClock(d.since)}`}
                </option>
              ))}
            </select>
          )}
          {phone && budget > 0 && (
            <div className="budget">
              <Meter label="Questions used" max={budget} value={phone.used} />
              <p className="small quiet">
                {me.organisation} asked it {phone.used} of {budget} questions in the last 24 hours.
                {usedUp && ` The next one is free at ${dayClock(phone.nextAt!)}.`}
              </p>
            </div>
          )}
        </div>

        <PurposeField purposes={purposes} value={purpose} onChange={setPurpose} />

        <div className="field">
          <span className="field-label">Where</span>
          <Segmented label="Where to ask about" name="where" full value={where} options={WHERE} onChange={setWhere} />
          {where === "zone" ? (
            zones.length === 0 ? (
              <p className="quiet small">There are no registered zones yet.</p>
            ) : (
              <ZoneSelect zones={zones} value={zoneId} onChange={setZoneId} />
            )
          ) : (
            <>
              <p className="small">
                {centre ? (
                  <>
                    Centre at <span className="numbers">{coords(centre.lat, centre.lon)}</span>
                  </>
                ) : (
                  "Click the map to place the centre."
                )}
              </p>
              <label className="slider">
                <span>
                  Radius <output className="numbers">{metres(radius)}</output>
                </span>
                <Slider min={RADIUS_METRES.min} max={1000} step={10} value={radius} onChange={setRadius} />
              </label>
              {about && <p className="small">{answeredFor(zones, about)}</p>}
            </>
          )}
          {zone && where === "zone" && needsCode(zone, { side }) && (
            <p className="quiet small">It has a site screen: a proof counts only if the phone scanned the code there during that time.</p>
          )}
        </div>

        <div className="field">
          <span className="field-label">The phone was</span>
          <Segmented label="Which side of it the phone was" name="side" full value={side} options={SIDE} onChange={setSide} />
        </div>

        <TimeField times={times} back={back} onChange={setTimes} />

        <HowField value={how} time={time} onChange={setHow} />

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="button wide" type="submit" disabled={!mayAsk || !deviceId || !about || !purpose || usedUp || asking}>
          {asking && <span className="spinner" />}
          Ask this phone
        </button>
      </form>
      <div className="stack">
        <ZoneMap zones={zones} about={about} focus={focus} onPick={pick} />
        {children}
      </div>
    </div>
  );
}

// What phones will make of a circle of the verifier's own. The registry is public, so
// this is no secret.
function answeredFor(zones: RegisteredZone[], circle: Shape): string {
  const around = zonesCovering({ zones }, circle)[0];
  return around
    ? `Phones answer for ${around.name}, ${sizeText(around)}: the smallest registered zone around this circle.`
    : "No registered zone contains this circle, so phones will refuse the question.";
}
