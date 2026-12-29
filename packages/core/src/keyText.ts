// A signing key as text, for wherever one has to be kept outside a browser: in a program's
// settings, or in the admin's recovery file. Whoever has the text can sign with it, so it is
// as secret as a password. A browser's other keys can't be read out (device.ts), which is why
// a program gets one made for it.
//
// It is "qgk_" and 96 bytes in base64url: the private number, and the two coordinates of the
// public point.

import { fromBase64url, toBase64url } from "./bytes.ts";
import { generateDeviceKeyPair, keysFromPair, type DeviceKeys } from "./device.ts";

const TEXT = /^qgk_([A-Za-z0-9_-]{128})$/;
const KEY = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export const newKeyText = async (): Promise<string> => (await keyTextOf(await generateDeviceKeyPair(true)))!;

// Undefined for one that can't be read out.
export async function keyTextOf({ privateKey }: CryptoKeyPair): Promise<string | undefined> {
  if (!privateKey.extractable) return undefined;
  const { d, x, y } = await crypto.subtle.exportKey("jwk", privateKey);
  return `qgk_${toBase64url(new Uint8Array([d, x, y].flatMap((part) => [...fromBase64url(part!)])))}`;
}

export const isKeyText = (text: string) => TEXT.test(text.trim());

// Both throw on anything but a whole key. What they return can't be read out again.
export const keysFromText = async (text: string): Promise<DeviceKeys> => keysFromPair(await pairFromText(text));

export async function pairFromText(text: string): Promise<CryptoKeyPair> {
  const pair = await pairFrom(text.trim()).catch(() => undefined);
  if (!pair) throw new Error("That isn't a QueryGuard key, or not a whole one.");
  return pair;
}

async function pairFrom(text: string): Promise<CryptoKeyPair | undefined> {
  const found = TEXT.exec(text);
  if (!found) return undefined;
  const bytes = fromBase64url(found[1]);
  const [d, x, y] = [0, 32, 64].map((at) => toBase64url(bytes.subarray(at, at + 32)));
  const point = { kty: "EC", crv: "P-256", x, y };
  const pair = {
    privateKey: await crypto.subtle.importKey("jwk", { ...point, d }, KEY, false, ["sign"]),
    publicKey: await crypto.subtle.importKey("jwk", point, KEY, true, ["verify"]),
  };
  // The two are only taken for a pair once they have worked as one.
  const probe = new Uint8Array(32);
  return (await crypto.subtle.verify(SIGN, pair.publicKey, await crypto.subtle.sign(SIGN, pair.privateKey, probe), probe)) ? pair : undefined;
}
