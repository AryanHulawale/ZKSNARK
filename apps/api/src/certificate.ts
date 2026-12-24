// The certificate this server makes for itself. Browsers allow keys, GPS and the camera only
// on localhost or over HTTPS, so a phone on the same network has to be served over HTTPS, and
// no public authority vouches for an address like 192.168.0.7. The phone's browser says so
// once, and its owner can compare the fingerprint with the one on the computer's screen.
//
// An X.509 certificate (RFC 5280) for a P-256 key, written in DER by hand: Node can read
// certificates but not make them.

import { createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type Certificate = { key: string; cert: string; fingerprint: string }; // PEM, PEM, and its SHA-256

const DAY_MS = 86_400_000;
const LASTS_DAYS = 396; // with the day before, still under the 398 that phones accept
const RENEW_DAYS = 30;
const NAME = "QueryGuard on this computer";

// ---------------- DER: every value is a tag, a length and the contents ----------------

type Bytes = Buffer | number[];

function der(tag: number, ...contents: Bytes[]): Buffer {
  const body = Buffer.concat(contents.map((c) => Buffer.from(c)));
  const n = body.length;
  const length = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

const sequence = (...items: Bytes[]) => der(0x30, ...items);
const octets = (contents: Bytes) => der(0x04, contents);
const bits = (contents: Bytes, unused = 0) => der(0x03, [unused], contents);

function oid(dotted: string): Buffer {
  const base128 = (n: number): number[] => (n < 0x80 ? [n] : [...base128(n >> 7).map((digit) => digit | 0x80), n & 0x7f]);
  const [first, second, ...rest] = dotted.split(".").map(Number);
  return der(0x06, [first * 40 + second, ...rest.flatMap(base128)]);
}

// Years up to 2049 are written with two digits, later ones with four.
function time(ms: number): Buffer {
  const text = `${new Date(ms).toISOString().slice(0, 19).replace(/[-:T]/g, "")}Z`;
  return text < "2050" ? der(0x17, Buffer.from(text.slice(2))) : der(0x18, Buffer.from(text));
}

// ---------------- the certificate ----------------

const ECDSA_WITH_SHA256 = sequence(oid("1.2.840.10045.4.3.2"));
const extension = (id: string, value: Buffer, critical = false) => sequence(oid(id), critical ? [0x01, 0x01, 0xff] : [], octets(value));

export function makeCertificate(addresses: readonly string[], now: number): Certificate {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const name = sequence(der(0x31, sequence(oid("2.5.4.3"), der(0x0c, Buffer.from(NAME)))));
  const number = randomBytes(16);
  number[0] = 0x40 | (number[0] & 0x3f); // positive, and never starting with zeros
  const ours = [...new Set(["127.0.0.1", ...addresses])];
  const extensions = sequence(
    extension("2.5.29.19", sequence(), true), // it can't vouch for other certificates
    extension("2.5.29.15", bits([0x80], 7), true), // its key signs, and nothing else
    extension("2.5.29.37", sequence(oid("1.3.6.1.5.5.7.3.1"))), // for a web server
    extension("2.5.29.17", sequence(der(0x82, Buffer.from("localhost")), ...ours.map((ip) => der(0x87, ip.split(".").map(Number))))),
  );
  const contents = sequence(
    der(0xa0, der(0x02, [2])), // version 3
    der(0x02, number),
    ECDSA_WITH_SHA256,
    name,
    sequence(time(now - DAY_MS), time(now + LASTS_DAYS * DAY_MS)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, extensions),
  );
  const cert = new X509Certificate(sequence(contents, ECDSA_WITH_SHA256, bits(sign("sha256", contents, privateKey))));
  return { key: String(privateKey.export({ type: "pkcs8", format: "pem" })), cert: cert.toString(), fingerprint: cert.fingerprint256 };
}

// The one in this file, unless it's about to run out or this computer has a new address.
export function keptCertificate(file: string, addresses: readonly string[], now: number): Certificate {
  try {
    const { key, cert } = JSON.parse(readFileSync(file, "utf8")) as Certificate;
    const read = new X509Certificate(cert);
    const lasts = Date.parse(read.validFrom) <= now && Date.parse(read.validTo) > now + RENEW_DAYS * DAY_MS;
    if (lasts && addresses.every((ip) => read.checkIP(ip)) && read.checkPrivateKey(createPrivateKey(key))) return { key, cert, fingerprint: read.fingerprint256 };
  } catch {
    // none yet, or it can't be read: make one
  }
  const made = makeCertificate(addresses, now);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(made, null, 2), { mode: 0o600 });
  return made;
}
