// How an answer leaves the phone (phase 5): QueryGuard rules on the question, the phone
// makes the answer, QueryGuard's record of it is saved, and only then is anything sent.
// If the phone is closed or loses its connection on the way, the record may count an
// answer nobody received, but never misses one that somebody did.
//
// An answer QueryGuard withholds goes out as an ordinary decline, and no proof is tried, so
// that nothing about it differs from the answer of a phone that wasn't there.
//
// A server restored from a backup may have lost the batch a proof was made from. The phone
// then forgets that batch and proves from another. Each try shows one more time the phone
// was in the zone, so a question never gets more than MAX_TRIES of them.

import type { QueryGuard, Ruling } from "./guard.ts";
import type { PhoneResponse, Query } from "./protocol.ts";
import type { ProverDevice } from "./prover.ts";
import type { RegisteredZone } from "./registry.ts";
import type { QueryState } from "./wire.ts";

const MAX_TRIES = 3;

// What the server made of an answer: how it closed the question, or why it wouldn't take
// it, with the root of the batch that reason is about.
export type Receipt = { state: QueryState } | { reason: string; root?: string };

export type Answering = {
  phone: ProverDevice;
  guard: QueryGuard;
  query: Query;
  now: () => number;
  decline?: boolean; // the owner said no
  agreed?: Ruling; // the ruling the owner was shown: if it has changed since, nothing is sent
  stepUp: () => Promise<string | undefined>; // seal a fresh fix on its own and send it; returns its root, if there was one
  save: () => Promise<void>; // keep the guard's state
  send: (response: PhoneResponse) => Promise<Receipt>; // throws if the server couldn't be reached
  onStep?: (step: "stepping-up" | "proving" | "sending") => void | Promise<void>;
};

// `sent` is the last answer sent. It is missing if nothing was: QueryGuard ignores the
// question, or no longer rules what the owner was shown. `refused` says why the server took
// no proof, where one was sent before this "no proof"; `lost` lists the batches it has lost.
export type Answered =
  | { ruling: Ruling; sent?: undefined; receipt?: undefined; stepUp?: undefined; refused?: undefined; lost?: undefined }
  | { ruling: Ruling; sent: PhoneResponse; receipt: Receipt; stepUp?: string; refused?: string; lost: string[] };

export async function answerQuestion(o: Answering): Promise<Answered> {
  const { phone, guard, query } = o;
  const now = o.now();
  const ruling = await guard.rule(query, now);
  if (ruling.action === "ignore") return { ruling };
  if (o.agreed && JSON.stringify(o.agreed) !== JSON.stringify(ruling)) return { ruling };

  const tell = async (response: PhoneResponse): Promise<Receipt> => {
    guard.record(query, ruling, now, response.kind === "proof" ? "yes" : "no"); // a refusal's answer isn't recorded
    await o.save();
    await o.onStep?.("sending");
    return o.send(response);
  };

  let steppedUp = false;
  let stepUp: string | undefined;
  const prove = async (zone: RegisteredZone): Promise<PhoneResponse> => {
    const plan = phone.plan(query, zone, { stepUp });
    if (plan?.gate === "step-up" && !steppedUp) {
      steppedUp = true;
      await o.onStep?.("stepping-up");
      stepUp = await o.stepUp();
    }
    if (plan) await o.onStep?.("proving");
    return phone.respond(query, zone, { stepUp });
  };

  let response: PhoneResponse;
  if (ruling.action === "deny") response = await phone.refuse(query.queryId, ruling.reason, guard.registry!.policy.refusals);
  else if (ruling.action === "withhold" || o.decline) response = await phone.decline(query.queryId);
  else response = await prove(ruling.zone);

  let receipt = await tell(response);
  let refused: string | undefined;
  const lost: string[] = [];
  for (let tries = 1; "reason" in receipt && response.kind === "proof" && "zone" in ruling; tries += 1) {
    refused = receipt.reason;
    const gone = refused === "unknown-commitment" ? response.proofs.find((p) => "root" in receipt && p.root === receipt.root)?.root : undefined;
    if (gone !== undefined) {
      lost.push(gone);
      phone.forget(gone);
    }
    // Anything else would be refused again (say, the batch was sealed after the question).
    // Close the question with no proof rather than leave it hanging.
    const again = gone !== undefined && tries < MAX_TRIES;
    response = again ? await prove(ruling.zone) : await phone.decline(query.queryId);
    receipt = await tell(response);
  }
  if (response.kind === "proof") refused = undefined;
  guard.done(query.queryId);
  await o.save();
  return { ruling, sent: response, receipt, stepUp, refused, lost };
}
