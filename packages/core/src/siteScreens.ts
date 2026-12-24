// The site screens that wait to be linked to a zone. Each makes its own key and tells the
// server, so the authorizer can pick it from a list instead of typing the key in. Anybody
// can send one, so it counts for nothing until the authorizer has compared its fingerprint
// with the one on the screen and published it. Kept in memory: a screen says it is there
// every minute.

export type SiteScreen = { publicKey: string; name: string; at: number }; // when it was last heard from

const FORGET_SECONDS = 3600;
const MOST = 50;

export class SiteScreens {
  readonly #screens = new Map<string, SiteScreen>(); // by key, the longest silent first

  heard(publicKey: string, name: string, now: number): void {
    this.#screens.delete(publicKey);
    this.#screens.set(publicKey, { publicKey, name, at: now });
    if (this.#screens.size > MOST) this.#screens.delete(this.#screens.keys().next().value!);
  }

  // The latest heard from first.
  list(now: number): SiteScreen[] {
    return [...this.#screens.values()].filter((s) => s.at > now - FORGET_SECONDS).reverse();
  }
}
