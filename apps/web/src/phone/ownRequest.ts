// What a phone asks the server about itself: its part of the log, everything the server has
// about it, and to have that erased. Only the phone can: each request is signed with its
// key, and good for a minute.

import type { OwnRequest } from "#core/protocol.ts";
import type { Refusal } from "#core/wire.ts";
import { reasonText } from "../shared/format.ts";
import { httpProblem, type Call } from "../shared/http.ts";

type Asker = { deviceId: string; signed(what: OwnRequest, time: number): Promise<string> };

// Undefined if the server doesn't know the phone, and so has nothing about it.
export async function ownRequest<T>(call: Call, phone: Asker, what: OwnRequest, time: number, query = ""): Promise<T | undefined> {
  const { status, body } = await call<T | Refusal | null>(what === "erase" ? "POST" : "GET", `/api/devices/${phone.deviceId}/${what}${query}`, {
    headers: { "x-qg-time": String(time), "x-qg-signature": await phone.signed(what, time) },
    body: what === "erase" ? {} : undefined,
  });
  if (status === 200) return body as T;
  const reason = status === 401 ? (body as Refusal).reason : undefined;
  if (reason === "unknown-device") return undefined;
  throw new Error(reason ? `The server turned the request down: ${reasonText(reason)}.` : httpProblem(status));
}
