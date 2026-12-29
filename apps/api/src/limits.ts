// How often one sender may ask. Beyond that the answer is 429, with the seconds to wait in
// Retry-After; the pages and the client wait that long and ask again.
//
// Each sender has a bucket for each kind of request. It holds `burst` requests and refills
// at `perMinute`. The buckets are in this server's memory: they are for keeping one sender
// from slowing the others down, and nothing else depends on them.

export type Limit = { burst: number; perMinute: number };

// By address. Behind one address there may be a whole site: a thousand phones on its Wi-Fi,
// each asking for its questions every four seconds.
export const ADDRESS: Limit = { burst: 4000, perMinute: 20_000 };

// By address too, for what is expensive to answer or worth guessing at.
export const ROUTES: Record<string, Limit> = {
  "POST /api/admin/claim": { burst: 10, perMinute: 10 },
  "POST /api/registry": { burst: 20, perMinute: 10 },
  "POST /api/sites": { burst: 60, perMinute: 60 },
  "POST /api/devices": { burst: 600, perMinute: 120 },
  "POST /api/hook/test": { burst: 10, perMinute: 10 },
  "POST /api/headcounts/:headcountId/marks": { burst: 1000, perMinute: 600 },
};

// By phone and address together: anybody can name a phone, and mustn't use up its requests.
export const PHONE: Limit = { burst: 120, perMinute: 120 };

// By account, wherever it asks from. A round goes to a thousand phones at once.
export const VERIFIER: Limit = { burst: 1200, perMinute: 1200 };

type Bucket = { left: number; at: number };

export class Limiter {
  readonly #now: () => number; // ms
  readonly #most: number;
  readonly #buckets = new Map<string, Bucket>(); // the one used last at the end

  constructor({ now = () => performance.now(), most = 100_000 }: { now?: () => number; most?: number } = {}) {
    this.#now = now;
    this.#most = most;
  }

  get size() {
    return this.#buckets.size;
  }

  // The seconds this sender has to wait: 0 if the request may go on.
  take(sender: string, { burst, perMinute }: Limit): number {
    const now = this.#now();
    const before = this.#buckets.get(sender) ?? { left: burst, at: now };
    const left = Math.min(burst, before.left + ((now - before.at) / 60_000) * perMinute);
    const allowed = left >= 1;
    this.#buckets.delete(sender);
    this.#buckets.set(sender, { left: allowed ? left - 1 : left, at: now });
    if (this.#buckets.size > this.#most) this.#buckets.delete(this.#buckets.keys().next().value!);
    return allowed ? 0 : Math.max(1, Math.ceil(((1 - left) / perMinute) * 60));
  }
}
