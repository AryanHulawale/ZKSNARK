// The device's own location, as fixes.
//
// A browser reports a watched position again only when it has changed, and a request that
// joins a running watch waits for that too. So a phone lying on a desk goes quiet. Whenever
// a fix is wanted from it now, the watch is let go of, which makes the browser look again.

import type { Fix } from "./engine.ts";

export class Gps {
  readonly #tell: { fix(fix: Fix): void; problem(denied: boolean): void };
  readonly #source: Geolocation;
  #on = false;
  #watch: number | null = null;
  #last: number | null = null; // the time of the running watch's last fix

  constructor(tell: { fix(fix: Fix): void; problem(denied: boolean): void }, source: Geolocation) {
    this.#tell = tell;
    this.#source = source;
  }

  start(): void {
    this.#on = true;
    this.#look();
  }

  stop(): void {
    this.#on = false;
    this.#letGo();
  }

  // Look again if the last fix is from before `since`. A watch that has had none yet is left
  // alone: it is still searching, and would have to start over.
  refresh(since: number): void {
    if (this.#last === null || this.#last >= since) return;
    this.#letGo();
    this.#look();
  }

  // A fix taken now, not one remembered. Null if none comes in time (milliseconds).
  async now(timeout: number): Promise<Fix | null> {
    this.#letGo();
    const fix = await new Promise<Fix | null>((done) =>
      this.#source.getCurrentPosition((p) => done(fixFrom(p)), () => done(null), { enableHighAccuracy: true, maximumAge: 0, timeout }),
    );
    if (this.#on) this.#look();
    return fix;
  }

  #look(): void {
    this.#watch ??= this.#source.watchPosition(
      (p) => {
        const fix = fixFrom(p);
        this.#last = fix.at;
        this.#tell.fix(fix);
      },
      (e) => this.#tell.problem(e.code === 1), // 1: the owner said no
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
  }

  #letGo(): void {
    if (this.#watch !== null) this.#source.clearWatch(this.#watch);
    this.#watch = null;
    this.#last = null;
  }
}

function fixFrom({ coords, timestamp }: GeolocationPosition): Fix {
  return { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy, at: Math.floor(timestamp / 1000), simulated: false };
}
