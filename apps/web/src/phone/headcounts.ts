// The anonymous headcounts this phone is asked to be in. It keeps its own time for them,
// apart from the phone's other requests: those are signed, and a mark that always came right
// after one would show whose it is.

import { countIn, momentFor, type CountingResult } from "#core/counting.ts";
import type { HeadcountIgnored, QueryGuard } from "#core/guard.ts";
import type { ProverDevice } from "#core/prover.ts";
import type { EntriesJson, OpenHeadcount } from "#core/wire.ts";
import { headcountText } from "../shared/format.ts";
import type { Call } from "../shared/http.ts";
import { circuitFiles } from "../shared/proving.ts";

const MAX_SHOWN = 10;

export type HeadcountStatus = "asking" | "waiting" | "counting" | "left-out" | CountingResult;
export type HeadcountItem = {
  headcount: OpenHeadcount;
  who: string;
  there: boolean; // whether this phone has a reading it could be counted by
  status: HeadcountStatus;
  ignored?: HeadcountIgnored;
};

type Needs = {
  phone: ProverDevice;
  guard: QueryGuard;
  call: Call; // to the phone's server
  now: () => number; // by the server's clock
  nameOf: (verifierId: string) => string;
  save: () => Promise<void>; // the guard's state
  log: (text: string, sent?: unknown) => Promise<void>;
  changed: (items: HeadcountItem[]) => void;
};

export class Headcounts {
  readonly #needs: Needs;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #items: HeadcountItem[] = [];

  constructor(needs: Needs) {
    this.#needs = needs;
  }

  // Those the server has open, each time the phone hears from it. `asks` says whether the
  // owner wants to be asked before this verifier's.
  async take(open: OpenHeadcount[], asks: (verifierId: string) => boolean): Promise<void> {
    const { guard, phone, now, nameOf } = this.#needs;
    for (const { headcount, status } of this.#items) {
      const gone = !open.some((h) => h.headcountId === headcount.headcountId);
      if (gone && (status === "asking" || status === "waiting")) this.#finish(headcount.headcountId, "closed");
    }
    for (const headcount of open) {
      if (this.#items.some((i) => i.headcount.headcountId === headcount.headcountId)) continue;
      const ruling = await guard.ruleHeadcount(headcount, headcount.phones, now());
      if (ruling.action === "ignore" && ruling.reason === "repeated") continue; // dealt with before this page was loaded
      const item: HeadcountItem = { headcount, who: nameOf(headcount.verifierId), there: phone.canBeCounted(headcount), status: "waiting" };
      if (ruling.action === "ignore") Object.assign(item, { status: "ignored", ignored: ruling.reason });
      else if (asks(headcount.verifierId)) item.status = "asking";
      this.#items = [item, ...this.#items].slice(0, MAX_SHOWN);
      if (item.status === "waiting") this.#plan(headcount);
    }
    this.#needs.changed(this.#items);
  }

  // The owner's answer to one they were asked about.
  agree(headcountId: string): void {
    const item = this.#asking(headcountId);
    if (!item) return;
    this.#status(headcountId, "waiting");
    this.#plan(item.headcount);
  }

  async leaveOut(headcountId: string): Promise<void> {
    const { guard, now, save, log } = this.#needs;
    const item = this.#asking(headcountId);
    if (!item) return;
    const ruling = await guard.ruleHeadcount(item.headcount, item.headcount.phones, now());
    if (ruling.action === "count") guard.recordHeadcount(item.headcount, ruling.organisation, now());
    guard.done(headcountId);
    await save();
    this.#finish(headcountId, "left-out");
    await log(`Left out of ${item.who}'s headcount of ${headcountText(item.headcount, guard.registry?.zones ?? [])}, as you chose. Sent: nothing.`);
  }

  // The owner doesn't want to be counted any more.
  leaveAll(): void {
    for (const { headcount, status } of this.#items) {
      if (status === "asking" || status === "waiting") this.#finish(headcount.headcountId, "left-out");
    }
  }

  stop(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }

  #asking(headcountId: string): HeadcountItem | undefined {
    return this.#items.find((i) => i.headcount.headcountId === headcountId && i.status === "asking");
  }

  #plan(headcount: OpenHeadcount): void {
    const now = this.#needs.now();
    const wait = (momentFor(headcount, now) - now) * 1000;
    this.#timers.set(headcount.headcountId, setTimeout(() => void this.#count(headcount), wait));
  }

  async #count(headcount: OpenHeadcount): Promise<void> {
    const { phone, guard, call, now, save, log } = this.#needs;
    const id = headcount.headcountId;
    this.#status(id, "counting");
    const address = `/api/headcounts/${id}`;
    let sent: unknown;
    try {
      const result = await countIn({
        phone,
        guard,
        headcount,
        now,
        save,
        // With what a proof takes, so that loading those files says nothing either.
        entries: async () => {
          const [list] = await Promise.all([call<EntriesJson>("GET", `${address}/entries`), circuitFiles("headcount")]);
          return list.status === 200 ? list.body.entries : undefined;
        },
        send: async (mark) => {
          const { status, body } = await call<{ ok: boolean; reason?: string }>("POST", `${address}/marks`, { body: mark });
          sent = mark;
          return status === 404 ? { ok: false, reason: "expired" } : body;
        },
      });
      this.#finish(id, result);
      const who = this.#items.find((i) => i.headcount.headcountId === id)?.who ?? headcount.verifierId;
      const what = `${who}'s headcount of ${headcountText(headcount, guard.registry?.zones ?? [])}`;
      if (result === "counted") await log(`Counted in ${what}. Sent: an anonymous mark and its proof. Nothing in them says which phone they're from.`, sent);
      else if (result !== "ignored" && result !== "closed") await log(`Asked for the list of ${what}, and sent nothing: ${NOT_COUNTED[result]}.`);
    } catch {
      // The server can't be reached. Try again at another moment, for as long as it's open.
      if (now() >= headcount.closesAt) return this.#finish(id, "closed");
      this.#status(id, "waiting");
      this.#plan(headcount);
    }
  }

  #status(headcountId: string, status: HeadcountStatus): void {
    this.#items = this.#items.map((i) => (i.headcount.headcountId === headcountId ? { ...i, status } : i));
    this.#needs.changed(this.#items);
  }

  #finish(headcountId: string, status: HeadcountStatus): void {
    clearTimeout(this.#timers.get(headcountId));
    this.#timers.delete(headcountId);
    this.#status(headcountId, status);
  }
}

export const NOT_COUNTED: Record<"not-there" | "not-listed" | "bad-list", string> = {
  "not-there": "this phone has no reading you'd use from there",
  "not-listed": "this phone's readings from there weren't good enough, or reached the server too late",
  "bad-list": "the server's list doesn't have enough other phones on it to hide among",
};
