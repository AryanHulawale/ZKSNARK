// How a phone is counted in an anonymous headcount (headcount.ts).
//
// It waits for a random moment before the headcount closes, so that the time its mark
// arrives says nothing. (Its other requests are signed, so the moment must not follow from
// theirs, not even by whole seconds.) QueryGuard rules then, by the owner's latest choices.
// The phone asks for the server's list whether or not it was there, so that asking says
// nothing either, and sends a mark only if it was. As with an answer (answering.ts), its
// record is saved before anything is sent, so the phone may take itself for counted when it
// wasn't, but never the other way round.
//
// The list is the server's word. A phone sends nothing if there aren't enough entries of
// others on it to hide among.

import { randomFraction } from "./bytes.ts";
import type { QueryGuard } from "./guard.ts";
import type { Mark } from "./headcount.ts";
import type { ProverDevice } from "./prover.ts";
import type { OpenHeadcount } from "./wire.ts";

const LAST_CALL = 15; // s before it closes: time to make the proof and send it

// In seconds, and parts of one.
export function momentFor(h: { closesAt: number }, now: number): number {
  return now + randomFraction() * Math.max(0, h.closesAt - LAST_CALL - now);
}

// "not-there": the phone wasn't there, or its owner keeps that to themselves. "not-listed":
// it was, but its readings weren't good enough to count, or didn't reach the server in time.
export type CountingResult = "counted" | "not-there" | "not-listed" | "bad-list" | "closed" | "ignored";

export type Counting = {
  phone: ProverDevice;
  guard: QueryGuard;
  headcount: OpenHeadcount;
  now: () => number;
  entries: () => Promise<string[] | undefined>; // the server's list; none once the headcount has closed
  send: (mark: Mark) => Promise<{ ok: boolean; reason?: string }>; // like the one above, throws if the server couldn't be reached
  save: () => Promise<void>; // keep the guard's state
};

export async function countIn({ phone, guard, headcount: h, now, ...o }: Counting): Promise<CountingResult> {
  const ruling = await guard.ruleHeadcount(h, h.phones, now());
  if (ruling.action === "ignore") return "ignored";
  const list = await o.entries();
  if (!list) return "closed";
  guard.recordHeadcount(h, ruling.organisation, now());
  await o.save();
  const over = async (result: CountingResult) => {
    guard.done(h.headcountId);
    await o.save();
    return result;
  };

  const entries = list.map(BigInt);
  const own = phone.ownEntries();
  const others = new Set(entries.filter((e) => !own.has(e))).size; // at least one for each other phone
  if (others < h.phones - 1) return over("bad-list");
  const mark = await phone.mark(h, entries);
  if (!mark) return over(phone.canBeCounted(h) ? "not-listed" : "not-there");
  const sent = await o.send(mark);
  return over(sent.ok ? "counted" : sent.reason === "expired" ? "closed" : "bad-list");
}
