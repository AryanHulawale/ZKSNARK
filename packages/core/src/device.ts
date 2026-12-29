// Device identity: an ECDSA P-256 key pair made with WebCrypto. Verifiers and the
// authorizer sign with the same kind of key.
//
// P-256 is what Android Keystore (and iOS Secure Enclave) can hold in hardware, so the
// Android app can later swap this software key for a hardware-backed one without
// changing the protocol. In a browser the private key is created non-extractable and
// can be kept in IndexedDB as a CryptoKey.
//
// Wire formats: public key = base64url of the 65-byte uncompressed point;
// signature = base64url of the 64-byte r||s value WebCrypto produces.
// (Android Keystore returns DER signatures, which the app converts to r||s.)

import { digestId, fromBase64url, sha256, toBase64url } from "./bytes.ts";

const KEY = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export type DeviceKeys = {
  publicKey: string;
  deviceId: string;
  sign(message: string): Promise<string>;
};

const encode = (text: string) => new TextEncoder().encode(text);

// A new key pair. The private key is non-extractable: page code can sign with it but
// never read it out, even from IndexedDB. Only the admin's is made to be copied, for its
// recovery file, and is changed for one like the others after that.
export function generateDeviceKeyPair(copyable = false): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(KEY, copyable, ["sign", "verify"]);
}

// The device identity for a key pair, new or loaded from storage.
export async function keysFromPair(pair: CryptoKeyPair): Promise<DeviceKeys> {
  const publicKey = toBase64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  return {
    publicKey,
    deviceId: await deviceIdFor(publicKey),
    sign: async (message) => toBase64url(new Uint8Array(await crypto.subtle.sign(SIGN, pair.privateKey, encode(message)))),
  };
}

export async function createDeviceKeys(): Promise<DeviceKeys> {
  return keysFromPair(await generateDeviceKeyPair());
}

export async function deviceIdFor(publicKey: string): Promise<string> {
  return digestId(fromBase64url(publicKey));
}

// A key as people compare it, read out or side by side: 80 bits of its SHA-256 in groups
// of four, like "7F3A 09BC 11D2 4E5F A0C3".
export const fingerprint = (publicKey: string) => fingerprintOf(fromBase64url(publicKey));

// The same for a circuit's verification key, which decides what a proof means.
export const circuitFingerprint = (verificationKey: object) => fingerprintOf(new TextEncoder().encode(JSON.stringify(verificationKey)));

async function fingerprintOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = (await sha256(bytes)).subarray(0, 10);
  const hex = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex.toUpperCase().match(/.{4}/g)!.join(" ");
}

async function importPublicKey(publicKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64url(publicKey), KEY, false, ["verify"]);
}

export async function isDevicePublicKey(publicKey: string): Promise<boolean> {
  try {
    await importPublicKey(publicKey);
    return true;
  } catch {
    return false;
  }
}

// false (never an exception) for a wrong, malformed or unverifiable signature.
export async function verifySignature(publicKey: string, message: string, signature: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify(SIGN, await importPublicKey(publicKey), fromBase64url(signature), encode(message));
  } catch {
    return false;
  }
}
