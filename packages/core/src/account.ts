// Signing in with a name and a password, on the public website. The server never gets the
// password, nor anything it could sign with: the browser makes two keys from the password.
// One is sent, to show that whoever signs in knows it. The other stays, and opens the
// person's keys, which the server keeps for them sealed. So the same person can go on in any
// browser, and somebody who reads the server's storage can neither sign in nor change a rule.

import { fromBase64url, randomBytes, sha256, toBase64url } from "./bytes.ts";

export type Role = "admin" | "verifier";

export type Me = { name: string; role: Role; organisation: string; space: string; verifierId: string | null };
export type SignedIn = { me: Me; vault: string };
export type UserJson = { name: string; role: Role; verifierId: string | null; createdAt: number };
export type UsersJson = { users: UserJson[] };

// What the server is sent when somebody gets a password.
export type NewPassword = { auth: string; vault: string };

// What somebody needs to go on in another browser.
export type Vault =
  | { role: "admin"; key: string } // the key the rules are signed with, as text
  | { role: "verifier"; verifierId: string; token: string; key: string };

export const NAME = /^[a-z0-9][a-z0-9._@+-]{2,63}$/;
export const PROOF = /^[A-Za-z0-9_-]{43}$/; // 32 bytes
export const MAX_VAULT = 4000; // characters
export const SHORTEST_PASSWORD = 10;

const ROUNDS = 600_000; // of PBKDF2 with SHA-256, as OWASP asks for

export const plainName = (typed: string) => typed.normalize("NFKC").trim().toLowerCase();
const plain = (password: string) => password.normalize("NFKC");
const encode = (text: string) => new TextEncoder().encode(text);

export const nameProblem = (typed: string): string | undefined =>
  NAME.test(plainName(typed)) ? undefined : "Take a username of 3 to 64 letters, digits, dots or dashes. An email address will do.";

const COMMON = /^(.)\1*$|^(?:password|qwerty|abcdef|12345|queryguard)/i;

export function passwordProblem(password: string, name: string): string | undefined {
  if (plain(password).length < SHORTEST_PASSWORD) return `Take a password of ${SHORTEST_PASSWORD} characters or more.`;
  if (COMMON.test(password) || plain(password).toLowerCase() === plainName(name)) return "That password is too easy to guess. Three or four words that don't belong together make a good one.";
  return undefined;
}

type Keys = { auth: string; sealing: CryptoKey };

// The name is the salt, so that a browser can start before it has asked the server anything.
export async function keysFor(name: string, password: string): Promise<Keys> {
  const salt = await sha256(encode(`queryguard/account/v1\n${plainName(name)}`));
  const typed = await crypto.subtle.importKey("raw", encode(plain(password)), "PBKDF2", false, ["deriveBits"]);
  const master = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, typed, 256);
  const from = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits", "deriveKey"]);
  const use = (what: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encode(`queryguard/account/v1/${what}`) });
  return {
    auth: toBase64url(new Uint8Array(await crypto.subtle.deriveBits(use("sign-in"), from, 256))),
    sealing: await crypto.subtle.deriveKey(use("vault"), from, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
  };
}

const cipher = (name: string, iv: Uint8Array<ArrayBuffer>) => ({ name: "AES-GCM", iv, additionalData: encode(`queryguard/vault/v1\n${plainName(name)}`) });

export async function sealVault(name: string, { sealing }: Keys, vault: Vault): Promise<string> {
  const nonce = randomBytes(12);
  const sealed = await crypto.subtle.encrypt(cipher(name, nonce), sealing, encode(JSON.stringify(vault)));
  return `${toBase64url(nonce)}.${toBase64url(new Uint8Array(sealed))}`;
}

export async function openVault(name: string, { sealing }: Keys, text: string): Promise<Vault> {
  try {
    const [nonce, sealed] = text.split(".").map(fromBase64url);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(cipher(name, nonce), sealing, sealed))) as Vault;
  } catch {
    throw new Error("The keys of this account can't be opened with that password.");
  }
}

export async function newPassword(name: string, password: string, vault: Vault): Promise<NewPassword> {
  const keys = await keysFor(name, password);
  return { auth: keys.auth, vault: await sealVault(name, keys, vault) };
}
