// Small byte helpers that work the same in browsers and Node (no Buffer).

export function toBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Throws on text that is not base64url.
export function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new SyntaxError("not base64url");
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

// The first 128 bits of SHA-256, base64url: 22 characters. Ids of phones and questions.
export async function digestId(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return toBase64url((await sha256(bytes)).subarray(0, 16));
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

// Evenly from 0 up to 1, and nobody's guess.
export function randomFraction(): number {
  const [a, b, c, d] = randomBytes(4);
  return (a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d) / 2 ** 32;
}

// A uniformly random 248-bit number: always below the BN254 field size (about 2^253.6),
// so it can be used directly as a salt or nonce inside the circuit.
export function randomFieldElement(): bigint {
  let n = 0n;
  for (const b of crypto.getRandomValues(new Uint8Array(31))) n = (n << 8n) | BigInt(b);
  return n;
}
