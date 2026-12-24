// The phone decides who may ask about it. Each change (grant or revoke) is signed by the
// phone's key and stamped with the phone's clock; the server keeps the latest change per
// verifier and refuses any question that has no current grant behind it.

import type { DeviceKeys } from "./device.ts";

export type ConsentAction = "grant" | "revoke";
export type Consent = { deviceId: string; verifierId: string; action: ConsentAction; time: number };
export type SignedConsent = Consent & { signature: string };

export function consentMessage(c: Consent): string {
  return ["queryguard/consent/v1", c.deviceId, c.verifierId, c.action, c.time].join("\n");
}

export async function signConsent(
  keys: Pick<DeviceKeys, "deviceId" | "sign">,
  verifierId: string,
  action: ConsentAction,
  time: number,
): Promise<SignedConsent> {
  const consent: Consent = { deviceId: keys.deviceId, verifierId, action, time };
  return { ...consent, signature: await keys.sign(consentMessage(consent)) };
}
