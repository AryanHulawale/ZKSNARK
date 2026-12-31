// The verifier's own check of an answer, in this browser: the same checkAnswer the
// tests run (its own question, a zone from the rules the authorizer signed, this phone's
// signed batches, valid proofs), with snarkjs and the circuit's verification key doing the
// Groth16 part.

import { checkAnswer, checkHeadcount, type Verdict } from "#core/check.ts";
import type { DeviceKeys } from "#core/device.ts";
import type { HeadcountResult, ResultJson } from "#core/wire.ts";
import { get } from "../shared/http.ts";
import { verifyProof } from "../shared/proofs.ts";
import { fetchEdition } from "./rules.ts";
import { auth } from "./session.ts";

// `again`: something was missing for the check, so it says nothing about the answer yet.
export type Check = { state: "checking" } | { state: "valid" } | { state: "invalid"; reason: string; again?: true };

export async function checkProof(token: string, result: ResultJson, keys: DeviceKeys | null): Promise<Check> {
  if (!keys) return { state: "invalid", reason: "Not checked: the key that signed the question isn't in this browser.", again: true };
  try {
    const edition = await fetchEdition(token, result.edition ?? 0);
    if (typeof edition === "string") return { state: "invalid", reason: edition };
    return found(await checkAnswer(result, { verifyProof: await verifyProof("geofence"), ownKey: keys.publicKey, zones: edition.registry.zones }));
  } catch {
    return { state: "invalid", reason: "Not checked: the verification key or the rules didn't load. Reload the page to try again.", again: true };
  }
}

// The same, once for each answer: it never changes. One that couldn't be checked is another time.
const answers = new Map<string, Promise<Check>>();

export function checkOnce(token: string, result: ResultJson, keys: DeviceKeys | null): Promise<Check> {
  const about = `${result.queryId} ${keys?.publicKey}`;
  let check = answers.get(about);
  if (!check) {
    check = checkProof(token, result, keys);
    answers.set(about, check);
    void check.then((c) => c.state === "invalid" && c.again && answers.delete(about));
  }
  return check;
}

const found = (verdict: Verdict): Check => (verdict.valid ? { state: "valid" } : { state: "invalid", reason: verdict.reason });

// The same for a headcount, with all its marks. Checked once, since a closed one never
// changes; it comes from the server again only if that failed.
const counts = new Map<string, Promise<Check>>();

export function checkCount(headcountId: string, keys: DeviceKeys | null, token: string): Promise<Check> {
  if (!keys) return Promise.resolve({ state: "invalid", reason: "Not checked: the key that signed the headcount isn't in this browser." });
  const about = `${headcountId} ${keys.publicKey}`;
  let check = counts.get(about);
  if (!check) {
    check = checkMarks(headcountId, keys, token).catch((): Check => {
      counts.delete(about);
      return { state: "invalid", reason: "Not checked: the marks or the rules didn't load. Reload the page to try again." };
    });
    counts.set(about, check);
  }
  return check;
}

async function checkMarks(headcountId: string, keys: DeviceKeys, token: string): Promise<Check> {
  const result = await get<HeadcountResult>(`/api/headcounts/${headcountId}`, auth(token));
  const edition = await fetchEdition(token, result.edition);
  if (typeof edition === "string") return { state: "invalid", reason: edition };
  return found(await checkHeadcount(result, { verifyProof: await verifyProof("headcount"), ownKey: keys.publicKey, zones: edition.registry.zones }));
}
