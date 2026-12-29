// A text in a file that only a passphrase opens: the admin's key, or what a dashboard keeps
// in its browser, to go on with in another one.
//
// The key comes from the passphrase by PBKDF2 with SHA-256, and the text is encrypted with
// AES-256-GCM. What the file is about stands in the clear, so that somebody who finds it in a
// drawer knows what it is for, and is part of what is checked: it can't be changed. The
// numbers belong to the file's version and aren't read from the file, so nobody can hand out
// one with weaker ones.

import { fromBase64url, randomBytes, toBase64url } from "./bytes.ts";

const VERSION = 1;
const ROUNDS = 1_000_000; // OWASP asks for 600,000 at least
const SHORTEST = 12; // characters. A file can be tried on for years, unlike a sign-in.
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; // without i, l, o, 0 and 1

const KINDS = { "admin-key": "an admin's recovery file", dashboard: "a copy of a verifier's dashboard" } as const;
export type Kind = keyof typeof KINDS;
export type About = Record<string, string>;
type File = { queryguard: Kind; version: number; about: About; salt: string; nonce: string; sealed: string };

const encode = (text: string) => new TextEncoder().encode(text);
const plain = (passphrase: string) => passphrase.normalize("NFKC").trim();

export const passphraseProblem = (passphrase: string): string | undefined =>
  plain(passphrase).length < SHORTEST ? `Take a passphrase of ${SHORTEST} characters or more.` : undefined;

// Five groups of five, about 124 bits: more than anybody can guess, and short enough to write down.
export function newPassphrase(): string {
  const picked: string[] = [];
  while (picked.length < 25) {
    const [byte] = randomBytes(1);
    if (byte < LETTERS.length * 8) picked.push(LETTERS[byte % LETTERS.length]);
  }
  return picked.join("").match(/.{5}/g)!.join("-");
}

export async function seal(kind: Kind, about: About, text: string, passphrase: string): Promise<string> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new Error(problem);
  const [salt, nonce] = [randomBytes(16), randomBytes(12)];
  const sealed = await crypto.subtle.encrypt(cipher(kind, about, nonce), await keyFrom(passphrase, salt), encode(text));
  const file: File = { queryguard: kind, version: VERSION, about, salt: toBase64url(salt), nonce: toBase64url(nonce), sealed: toBase64url(new Uint8Array(sealed)) };
  return `${JSON.stringify(file, null, 2)}\n`;
}

// What it says it is about. That is only certain once it has been opened.
export const aboutOf = (kind: Kind, text: string): About => fileFrom(kind, text).about;

export async function unseal(kind: Kind, text: string, passphrase: string): Promise<string> {
  const { about, salt, nonce, sealed } = fileFrom(kind, text);
  try {
    const opened = await crypto.subtle.decrypt(cipher(kind, about, fromBase64url(nonce)), await keyFrom(passphrase, fromBase64url(salt)), fromBase64url(sealed));
    return new TextDecoder().decode(opened);
  } catch {
    throw new Error("The passphrase is wrong, or the file was changed.");
  }
}

function fileFrom(kind: Kind, text: string): File {
  const file = parsed(text);
  if (typeof file?.queryguard !== "string" || !Object.hasOwn(KINDS, file.queryguard)) throw new Error("This isn't a file that QueryGuard saved.");
  if (file.queryguard !== kind) throw new Error(`This is ${KINDS[file.queryguard]}, not ${KINDS[kind]}.`);
  if (typeof file.version === "number" && file.version > VERSION) throw new Error("This file is from a newer version of QueryGuard.");
  const texts = [file.salt, file.nonce, file.sealed, ...(isPlain(file.about) ? Object.values(file.about) : [undefined])];
  if (file.version !== VERSION || !texts.every((t) => typeof t === "string")) throw new Error("This file is not a whole one.");
  return file as File;
}

function parsed(text: string): Partial<File> | undefined {
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isPlain(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const cipher = (kind: Kind, about: About, iv: Uint8Array<ArrayBuffer>) => ({ name: "AES-GCM", iv, additionalData: encode(JSON.stringify(["queryguard/sealed", VERSION, kind, about])) });

async function keyFrom(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const typed = await crypto.subtle.importKey("raw", encode(plain(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, typed, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
