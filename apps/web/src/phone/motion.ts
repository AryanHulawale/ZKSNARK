// Whether the phone has lain still since its last fix, by its motion sensor. A position
// that moves while the phone lies on a desk is what a fake drive looks like.
//
// It says "still" only when it is sure: the sensor has to have reported all along, and
// never felt more than its own noise. Anything else is "don't know": a phone on the table
// of a smooth train hardly shakes either, and one whose page was asleep may have been
// carried anywhere. iPhones ask the owner first, which this page doesn't, so there it
// never knows.

const NOISE = 0.08; // m/s²: a phone at rest reads less
const ENOUGH = 50; // readings in a period; phones send 10 to 60 a second
const SILENCE = 3000; // ms without a reading: the sensor is off, or the page was asleep

export class Motion {
  #strongest = 0;
  #readings = 0;
  #heard = 0; // when the sensor last said something, or the period began
  #silent = false; // it said nothing for too long, somewhere in this period

  readonly #listen = ({ acceleration: a }: DeviceMotionEvent) => {
    if (a?.x != null && a.y != null && a.z != null) this.feel(Math.hypot(a.x, a.y, a.z));
  };

  start(): void {
    this.#reset(Date.now());
    window.addEventListener("devicemotion", this.#listen);
  }

  stop(): void {
    window.removeEventListener("devicemotion", this.#listen);
  }

  // One reading: how hard the phone was pushed, in m/s² without gravity, and when, in ms.
  feel(strength: number, at = Date.now()): void {
    this.#listenedUntil(at);
    this.#readings += 1;
    this.#strongest = Math.max(this.#strongest, strength);
  }

  // True if it has lain still since this was last asked; undefined if that isn't sure.
  stillSinceLast(at = Date.now()): true | undefined {
    this.#listenedUntil(at);
    const still = !this.#silent && this.#readings >= ENOUGH && this.#strongest < NOISE;
    this.#reset(at);
    return still || undefined;
  }

  #listenedUntil(at: number) {
    if (at - this.#heard > SILENCE) this.#silent = true;
    this.#heard = at;
  }

  #reset(at: number) {
    [this.#strongest, this.#readings, this.#heard, this.#silent] = [0, 0, at, false];
  }
}
