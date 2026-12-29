// What the owner keeps to themselves, whoever asks: private places, quiet hours, and a
// pause of the recording.

import { useState, type FormEvent } from "react";
import { PRIVATE_RADIUS, quietProblem } from "#core/privacy.ts";
import { clock, coords, metres } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { Card } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";

const HOUR = 3600;
const clockTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

export function KeptBack({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  return (
    <Card
      title="What you keep to yourself"
      about={`Readings from these places and hours are never used for an answer. The verifier gets "no proof", as if you had been somewhere else.`}
      flush
    >
      <PrivatePlaces s={s} engine={engine} />
      <QuietHours s={s} engine={engine} />
      <Pause s={s} engine={engine} />
    </Card>
  );
}

function PrivatePlaces({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const [name, setName] = useState("");
  const here = s.settings.mode === "simulated" ? s.here : s.fix;

  function add(event: FormEvent) {
    event.preventDefault();
    if (!here) return;
    void engine.addPrivatePlace(name.trim() || "Home", here);
    setName("");
  }

  return (
    <div className="kept">
      <h3>Private places</h3>
      {s.privacy.places.length > 0 && (
        <ul className="kept-places">
          {s.privacy.places.map((p) => (
            <li key={p.id}>
              <Icon name="hidden" />
              <span>
                <strong>{p.name}</strong>
                <span className="sub">{metres(PRIVATE_RADIUS)} around a point near it</span>
              </span>
              <button className="button quiet compact" onClick={() => void engine.removePrivatePlace(p.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="one-line" onSubmit={add}>
        <input type="text" aria-label="A name for this place" placeholder="Home" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="button secondary" type="submit" disabled={!here}>
          Keep where I am now private
        </button>
      </form>
      <p className="quiet small">{here ? `This phone is at ${coords(here.lat, here.lon)} now.` : "Waiting for a GPS fix."}</p>
    </div>
  );
}

function QuietHours({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const { quiet } = s.privacy;
  const [times, setTimes] = useState({ from: clockTime(quiet?.from ?? 22 * 60), to: clockTime(quiet?.to ?? 7 * 60) });
  const [problem, setProblem] = useState<string | null>(null);

  function take(next: typeof times, on: boolean, off = quiet?.off) {
    setTimes(next);
    if (!on) {
      setProblem(null);
      return void engine.setQuiet(null);
    }
    const wanted = { from: minutesOf(next.from), to: minutesOf(next.to), off };
    const wrong = quietProblem(wanted) ?? null;
    setProblem(wrong);
    if (!wrong) void engine.setQuiet(wanted);
  }

  return (
    <div className="kept">
      <div className="setting">
        <h3>
          <label htmlFor="quiet-hours">Quiet hours</label>
        </h3>
        <input id="quiet-hours" type="checkbox" role="switch" className="switch" checked={quiet !== null} onChange={(e) => take(times, e.target.checked)} />
      </div>
      <div className="quiet-times">
        <label>
          From
          <input type="time" value={times.from} onChange={(e) => take({ ...times, from: e.target.value }, quiet !== null)} />
        </label>
        <label>
          to
          <input type="time" value={times.to} onChange={(e) => take({ ...times, to: e.target.value }, quiet !== null)} />
        </label>
        <span className="quiet small">Every day, by this device's clock</span>
      </div>
      {quiet && (
        <label className="ask-first small">
          <input type="checkbox" checked={quiet.off ?? false} onChange={(e) => take(times, true, e.target.checked)} />
          Don't record then either. The server sees that no batches come in.
        </label>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function Pause({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const { pausedUntil } = s.settings;
  const now = Math.floor(Date.now() / 1000);
  return (
    <div className="kept">
      <h3>Pause</h3>
      {now < pausedUntil ? (
        <>
          <p>{Number.isFinite(pausedUntil) ? `Recording is paused until ${clock(pausedUntil)}.` : "Recording is paused until you start it again."}</p>
          <div className="actions">
            <button className="button secondary" onClick={() => void engine.pause(0)}>
              <Icon name="play" />
              Start recording again
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="small quiet">Record nothing at all for a while. Unlike the two above, this shows: the server sees that no batches come in.</p>
          <div className="actions">
            <button className="button secondary" onClick={() => void engine.pause(now + HOUR)}>
              Pause for an hour
            </button>
            <button className="button secondary" onClick={() => void engine.pause(Number.POSITIVE_INFINITY)}>
              Pause until I start it again
            </button>
          </div>
        </>
      )}
    </div>
  );
}
