// Signed in as a verifier, with this browser's key for the account, if it has one.

import type { DeviceKeys } from "#core/device.ts";
import type { AccountJson } from "#core/wire.ts";
import { api, httpProblem } from "../shared/http.ts";
import { needSecurePage } from "../shared/storage.ts";
import { syncClock } from "../shared/time.ts";
import { loadSigner, makeSigner } from "./signer.ts";

export type Session = { token: string; me: AccountJson; keys: DeviceKeys | null };

export const auth = (token: string) => ({ authorization: `Bearer ${token}` });

// The first browser to sign in makes the account's key and sends it in. In any other, the
// person decides whether to replace that key. No session means the token doesn't work.
export async function signIn(token: string): Promise<Session | null> {
  needSecurePage();
  await syncClock();
  const { status, body: me } = await api<AccountJson>("GET", "/api/me", { headers: auth(token) });
  if (status === 401) return null;
  if (status !== 200) throw new Error(httpProblem(status));
  if (me.publicKey) return { token, me, keys: await loadSigner(me.verifierId) };
  return sendKey(token, me, await makeSigner(me.verifierId));
}

export async function sendKey(token: string, me: AccountJson, keys: DeviceKeys): Promise<Session & { keys: DeviceKeys }> {
  const { status } = await api("POST", "/api/me/key", { headers: auth(token), body: { publicKey: keys.publicKey } });
  if (status !== 200) throw new Error(httpProblem(status));
  return { token, me: { ...me, publicKey: keys.publicKey }, keys };
}
