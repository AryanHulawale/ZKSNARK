// One attack, question by question: the same phone and the same attacker, with any circle
// allowed and with QueryGuard in the way. It is worked like a video.

import { useEffect, useState } from "react";
import { Icon } from "../shared/Icon.tsx";
import { Slider } from "../shared/Slider.tsx";
import { Card } from "../shared/ui.tsx";
import { GUARD, LOOSE } from "./colours.ts";
import { attack } from "./results.ts";
import { long } from "./scale.ts";
import { WatchMap, type Step } from "./WatchMap.tsx";

const PACE = 1300; // ms between questions when it plays by itself
const LONGEST = Math.max(attack.steps["any circle"].length, attack.steps.queryguard.length);

function Side(props: { name: string; colour: string; steps: Step[]; taken: number; stuck: string }) {
  const { steps, taken } = props;
  const [step, over] = [steps[Math.min(taken, steps.length) - 1], taken > steps.length];
  return (
    <figure className="watch-side">
      <figcaption>
        <span className="key" style={{ background: props.colour }} />
        {props.name}
      </figcaption>
      <WatchMap region={attack.region} place={attack.place} steps={steps} taken={Math.min(taken, steps.length)} colour={props.colour} />
      <div className="watch-state" aria-live="polite">
        <p className="watch-left">
          <strong>{step ? long(step.width) : "10 km"}</strong> left to search, from side to side
        </p>
        <p>
          {!step && "Nothing asked yet."}
          {step && !over && (
            <>
              Question {taken}: was it within {long(step.spot[2])} of here? <strong>{step.said === "yes" ? "Yes" : "No"}</strong>
            </>
          )}
          {over && props.stuck}
        </p>
      </div>
    </figure>
  );
}

export function Watch() {
  const [taken, setTaken] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setTaken((t) => Math.min(LONGEST, t + 1)), PACE);
    return () => clearInterval(timer);
  }, [playing]);

  useEffect(() => {
    if (taken === LONGEST) setPlaying(false);
  }, [taken]);

  const go = (to: number) => {
    setPlaying(false);
    setTaken(Math.max(0, Math.min(LONGEST, to)));
  };

  return (
    <Card title="One attack, question by question" about="The same phone and the same attacker, twice. The dot is the phone, and the ring is the attacker's best guess.">
      <div className="watch-sides">
        <Side name="Any circle may be asked about" colour={LOOSE} steps={attack.steps["any circle"]} taken={taken} stuck="Found." />
        <Side name="QueryGuard decides" colour={GUARD} steps={attack.steps.queryguard} taken={taken} stuck="Stuck: every question that could tell it more would be refused." />
      </div>
      <div className="watch-controls">
        <button
          className="button"
          type="button"
          onClick={() => {
            if (taken === LONGEST) setTaken(0);
            setPlaying(!playing);
          }}
        >
          <Icon name={playing ? "pause" : "play"} size={16} />
          {playing ? "Pause" : taken === LONGEST ? "Play again" : "Play the attack"}
        </button>
        <button className="button secondary square" type="button" aria-label="Back one question" disabled={taken === 0} onClick={() => go(taken - 1)}>
          <Icon name="arrow" className="back" />
        </button>
        <button className="button secondary square" type="button" aria-label="Next question" disabled={taken === LONGEST} onClick={() => go(taken + 1)}>
          <Icon name="arrow" />
        </button>
        <label className="watch-slider">
          <span className="visually-hidden">Questions asked</span>
          <Slider min={0} max={LONGEST} value={taken} onChange={go} />
          <span className="numbers">
            {taken} of {LONGEST}
          </span>
        </label>
      </div>
    </Card>
  );
}
