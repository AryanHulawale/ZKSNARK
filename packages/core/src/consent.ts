// The phone decides who may ask about it. Each change (grant or revoke) is signed by the
// phone's key and stamped with the phone's clock; the server keeps the latest change per
// verifier and refuses any question that has no current grant behind it.

import type { DeviceKeys } from "./device.ts";

export type ConsentAction = "grant" | "revoke";
// `invite` says which invitation a grant takes up, if any (invite.ts).
export type Consent = { deviceId: string; verifierId: string; action: ConsentAction; time: number; invite?: string };
export type SignedConsent = Consent & { signature: string };

export function consentMessage(c: Consent): string {
  const said = [c.deviceId, c.verifierId, c.action, c.time];
  return (c.invite === undefined ? ["queryguard/consent/v1", ...said] : ["queryguard/consent/v2", ...said, c.invite]).join("\n");
}

export async function signConsent(
  keys: Pick<DeviceKeys, "deviceId" | "sign">,
  verifierId: string,
  action: ConsentAction,
  time: number,
  invite?: string,
): Promise<SignedConsent> {
  const consent: Consent = { deviceId: keys.deviceId, verifierId, action, time, ...(invite !== undefined && { invite }) };
  return { ...consent, signature: await keys.sign(consentMessage(consent)) };
}
