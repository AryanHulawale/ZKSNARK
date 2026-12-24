// The key this verifier signs its questions with, made in this browser and kept in it.
// The authorizer approves its public half; asking from another browser takes a new key
// and a new approval.

import { randomFieldElement } from "#core/bytes.ts";
import type { DeviceKeys } from "#core/device.ts";
import { signHeadcount, type Headcount } from "#core/headcount.ts";
import { queryToJson, signQuestion, type Question } from "#core/protocol.ts";
import type { AskRequest, HeadcountRequest } from "#core/wire.ts";
import { loadKeys, loadOrMakeKeys } from "../shared/keyring.ts";
import { openStorage } from "../shared/storage.ts";
import { serverNow } from "../shared/time.ts";

const ANSWER_WITHIN = 600; // s: the longest a question may stay open

export const storage = openStorage("queryguard-verifier");

export const loadSigner = (verifierId: string) => loadKeys(storage, verifierId);
export const makeSigner = (verifierId: string) => loadOrMakeKeys(storage, verifierId);

export type About = Omit<Question, "nonce" | "issuedAt" | "expiresAt">;

// A question, signed and ready to send. Its time is the server's, so this computer's
// clock doesn't matter.
export async function signedQuestion(keys: DeviceKeys, about: About): Promise<AskRequest> {
  const issuedAt = serverNow();
  const query = await signQuestion(keys, { ...about, nonce: randomFieldElement(), issuedAt, expiresAt: issuedAt + ANSWER_WITHIN });
  const { queryId: _id, verifierId: _verifier, ...body } = queryToJson(query);
  return body;
}

// The same for a headcount, which stays open for so many seconds.
export async function signedHeadcount(keys: DeviceKeys, about: Omit<Headcount, "issuedAt" | "closesAt">, openFor: number): Promise<HeadcountRequest> {
  const issuedAt = serverNow();
  const { headcountId: _id, verifierId: _verifier, ...body } = await signHeadcount(keys, { ...about, issuedAt, closesAt: issuedAt + openFor });
  return body;
}
