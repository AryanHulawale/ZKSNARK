// Where the phone's readings come from: its GPS, or for demos a simulated phone that goes
// where it is sent.

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { typedSpot, type Shape } from "#core/geo.ts";
import { clock, coords, distance, metres } from "../shared/format.ts";
import { Link } from "../router.tsx";
import { Icon } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { onThisComputer } from "../shared/server.ts";
import { Card } from "../shared/ui.tsx";
import { ACCURACY_METRES, type Accuracy, type PhoneEngine, type Snapshot, type Travel } from "./engine.ts";
import { SimMap } from "./SimMap.tsx";

const ACCURACIES: readonly (readonly [Accuracy, string])[] = [
  ["good", `Within ${metres(ACCURACY_METRES.good)}`],
  ["coarse", `Within ${metres(ACCURACY_METRES.coarse)}`],
  ["too-exact", "Within 0.5 m"],
];
const TRAVELS: readonly (readonly [Travel, string])[] = [
  ["walk", "Walks"],
  ["drive", "Drives"],
  ["jump", "Jumps"],
];
const SENSOR = [
  ["agrees", "Moves with it"],
  ["still", "Lies on a desk"],
] as const;

export function Location({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const source = (
    <Segmented
      label="Where readings come from"
      name="mode"
      full
      value={s.settings.mode}
      options={[
        ["gps", "This device's GPS"],
        ["simulated", "Simulated"],
      ]}
      onChange={(mode) => void engine.setMode(mode)}
    />
  );
  if (s.settings.mode === "simulated") return <Simulated s={s} engine={engine} source={source} />;
  return (
    <Card title="Location" className="location">
      {source}
      <p>
        {s.gpsProblem ??
          (s.fix ? `Last fix at ${clock(s.fix.at)}${s.fix.accuracy === null ? "" : `, accurate to ${metres(s.fix.accuracy)}`}.` : "Waiting for a GPS fix…")}
      </p>
      <div className="setting">
        <div>
          <label htmlFor="awake">Keep the screen on</label>
          <p>A page records only while it's open on the screen. It stops when the phone locks or you switch apps.</p>
        </div>
        <input id="awake" type="checkbox" role="switch" className="switch" checked={s.settings.awake} onChange={(e) => void engine.setAwake(e.target.checked)} />
      </div>
      <p className="quiet small">
        There is no map here on purpose: loading map tiles would tell the map server where you are. Fixes vaguer than 150 m aren't recorded.
      </p>
    </Card>
  );
}

function Simulated({ s, engine, source }: { s: Snapshot; engine: PhoneEngine; source: ReactNode }) {
  const target = s.settings.simulated;
  const here = s.here ?? target;
  const toGo = distance(here, target);
  const asked = useMemo<Shape[]>(() => s.questions.filter((q) => q.status === "open").map((q) => q.query.zone), [s.questions]);
  const [typed, setTyped] = useState({ lat: "", lon: "", problem: "" });

  function moveToTyped(event: FormEvent) {
    event.preventDefault();
    const spot = typedSpot(typed.lat, typed.lon, target);
    if (typeof spot === "string") return setTyped({ ...typed, problem: spot });
    void engine.moveTo(spot.lat, spot.lon);
    setTyped({ lat: "", lon: "", problem: "" });
  }

  return (
    <Card
      flush
      className="location"
      foot={
        onThisComputer() && (
          <p className="small quiet">
            This browser is only playing a phone. You can also <Link to="/connect">use a real one</Link>.
          </p>
        )
      }
    >
      <SimMap
        position={here}
        destination={target}
        zones={s.rules.registry?.zones}
        asked={asked}
        kept={s.privacy.places}
        onPick={(lat, lon) => void engine.moveTo(lat, lon)}
      />
      <div className="card-body">
        <h2>Location</h2>
        <p>
          {toGo < 1 ? (
            <>
              Your phone is at <span className="numbers nowrap">{coords(here.lat, here.lon)}</span>. Click the map to move it.
            </>
          ) : (
            <>
              On its way, with <span className="numbers">{metres(toGo)}</span> to go. Now at <span className="numbers nowrap">{coords(here.lat, here.lon)}</span>.
            </>
          )}
        </p>
        {source}
        <details className="more">
          <summary>
            Type a position <Icon name="chevron" size={16} />
          </summary>
          <form className="typed-position" onSubmit={moveToTyped}>
            <label>
              Latitude
              <input type="text" inputMode="decimal" value={typed.lat} onChange={(e) => setTyped({ ...typed, lat: e.target.value, problem: "" })} placeholder={target.lat.toFixed(5)} />
            </label>
            <label>
              Longitude
              <input type="text" inputMode="decimal" value={typed.lon} onChange={(e) => setTyped({ ...typed, lon: e.target.value, problem: "" })} placeholder={target.lon.toFixed(5)} />
            </label>
            <button className="button secondary" type="submit">
              Move here
            </button>
          </form>
          {typed.problem && (
            <p className="error" role="alert">
              {typed.problem}
            </p>
          )}
        </details>
        <details className="more">
          <summary>
            Try to fool the checks <Icon name="chevron" size={16} />
          </summary>
          <p className="small quiet">
            Let it drive somewhere while the phone lies on a desk, jump a kilometre or more, or claim fixes better than 1 m: each rates the batch Low.
            Coarse fixes rate it Medium.
          </p>
          <div className="field">
            <span className="field-label">Each fix claims to be</span>
            <Segmented label="Accuracy each simulated fix claims" name="accuracy" full value={s.settings.accuracy} options={ACCURACIES} onChange={(a) => void engine.setAccuracy(a)} />
          </div>
          <div className="field">
            <span className="field-label">To a new spot it</span>
            <Segmented label="How the simulated phone gets to a new spot" name="travel" full value={s.settings.travel} options={TRAVELS} onChange={(t) => void engine.setTravel(t)} />
          </div>
          <div className="field">
            <span className="field-label">Its motion sensor says it</span>
            <Segmented label="What the simulated motion sensor says" name="sensor" full value={s.settings.lies ? "still" : "agrees"} options={SENSOR} onChange={(v) => void engine.setLies(v === "still")} />
          </div>
        </details>
      </div>
    </Card>
  );
}
