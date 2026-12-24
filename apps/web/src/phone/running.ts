// This browser's own phone. There is one, started when its screen is first opened and kept
// after that, so it goes on recording and answering while other screens are open.

import { setRecording } from "../shared/recording.ts";
import { openStorage } from "../shared/storage.ts";
import { PhoneEngine, type Mode, type Snapshot } from "./engine.ts";

const keep = openStorage("queryguard-phone");
let engine: PhoneEngine | undefined;

export const runningPhone = () => engine;

// `mode` is where a new phone's readings come from, if its owner has just chosen.
export function phoneEngine(mode?: Mode): PhoneEngine {
  if (engine) return engine;
  const started = new PhoneEngine({ keep, own: true, settings: mode && { mode } });
  engine = started;
  started.subscribe(() => setRecording(isRecording(started.getSnapshot())));
  void started.start().then(() => mode && started.setMode(mode)); // kept for the next time
  return started;
}

// Whether this is a real phone, or a tablet, that has never opened the app. A computer just
// plays a phone, at a made-up place, so there is nothing to ask its owner first.
export async function isNewPhone(): Promise<boolean> {
  const handheld = navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
  return handheld && window.isSecureContext && (await keep.read<number>("format").catch(() => 0)) === undefined;
}

const isRecording = (s: Snapshot) => s.phase === "ready" && Date.now() / 1000 >= s.settings.pausedUntil && (s.settings.mode === "simulated" || (s.fix !== null && s.gpsProblem === null));

// In development, new code can't take over from a phone that is running: start the page again.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
