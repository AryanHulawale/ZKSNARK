// Site codes: evidence that a phone was at a site, beyond what its GPS says.
//
// GPS can be faked patiently enough that no check on the readings notices
// (docs/attack-lab.md). A site can close that gap with a screen of its own that shows a QR
// code, a new one every 30 seconds: the site key's signature over the zone and the half
// minute. The authorizer puts the site's key in the registry with its zone, and from then
// on an answer that a phone was inside that zone counts only with a code scanned there.
//
// The phone seals a scanned code into a batch: the batch's signed commitment carries a
// `witness`, a salted hash of the code. Every other batch carries a random one, so the
// server can't tell which batches hold a code, or whose. Only an answer about that zone
// opens it. Since the batch was committed before the question, nobody can look up a code
// afterwards; since the server wants the batch within three minutes of the code's half
// minute, nobody can bring one along later either.
//
// What it can't stop is a friend at the site who passes the code on at once, to a phone
// that also fakes its GPS.

import { randomBytes, sha256, toBase64url } from "./bytes.ts";
import { verifySignature, type DeviceKeys } from "./device.ts";
import type { Window } from "./protocol.ts";
import type { RegisteredZone } from "./registry.ts";

export const SLOT_SECONDS = 30;
export const CODE_ARRIVAL_SECONDS = 180; // from the start of a code's slot until its batch must be at the server
const CLOCK_SECONDS = 60; // how far a phone's clock may be off

export type SiteCode = { zoneId: string; slot: number; code: string };
// A code as the phone keeps it with its batch, ready to open the witness.
export type SealedCode = SiteCode & { salt: string };
// What an answer says to open the witness of the batch `root`. The zone is the answer's own.
export type OpenedCode = { root: string; slot: number; code: string; salt: string };

export const slotAt = (time: number) => Math.floor(time / SLOT_SECONDS);

// Whether an answer about this zone needs a code. A proof that a phone was elsewhere
// doesn't: it can't have scanned one.
export function needsCode(zone: { siteKey?: string }, q: { side: "inside" | "outside" }): boolean {
  return zone.siteKey !== undefined && q.side === "inside";
}

const slotMessage = (zoneId: string, slot: number) => ["queryguard/site/v1", zoneId, slot].join("\n");

export async function makeSiteCode(keys: Pick<DeviceKeys, "sign">, zoneId: string, now: number): Promise<SiteCode> {
  const slot = slotAt(now);
  return { zoneId, slot, code: await keys.sign(slotMessage(zoneId, slot)) };
}

export function isSiteCode(siteKey: string, c: SiteCode): Promise<boolean> {
  return verifySignature(siteKey, slotMessage(c.zoneId, c.slot), c.code);
}

// The link a site's QR code holds. The code comes after the #, so opening the link never
// sends it to any server.
// On the public website it also names the space the site is in.
export function siteCodeLink(origin: string, c: SiteCode, space?: string): string {
  return `${origin}/phone#${space ? `space=${space}&` : ""}site=${c.zoneId}.${c.slot}.${c.code}`;
}

// The code in a scanned or pasted link; undefined if there is none.
export function siteCodeFrom(text: string): SiteCode | undefined {
  const found = /[#&]site=([a-z0-9-]{3,40})\.(\d{1,12})\.([A-Za-z0-9_-]{86})$/.exec(text.trim());
  return found ? { zoneId: found[1], slot: Number(found[2]), code: found[3] } : undefined;
}

// What a phone makes of a link it scanned: the code and its zone, or why it won't do.
export type Scanned = { code: SiteCode; zone: RegisteredZone } | { problem: "no-code" | "unknown-zone" | "not-genuine" | "too-old" };
const TIME_TO_SEND = 30; // s: what must be left before the server won't take the code any more

export async function scannedCode(text: string, zones: readonly RegisteredZone[], now: number): Promise<Scanned> {
  const code = siteCodeFrom(text);
  if (!code) return { problem: "no-code" };
  const zone = zones.find((z) => z.zoneId === code.zoneId);
  if (!zone?.siteKey) return { problem: "unknown-zone" };
  if (!(await isSiteCode(zone.siteKey, code))) return { problem: "not-genuine" };
  const age = now - code.slot * SLOT_SECONDS;
  return age < -CLOCK_SECONDS || age > CODE_ARRIVAL_SECONDS - TIME_TO_SEND ? { problem: "too-old" } : { code, zone };
}

export async function sealCode(c: SiteCode): Promise<{ code: SealedCode; witness: string }> {
  const code = { ...c, salt: toBase64url(randomBytes(16)) };
  return { code, witness: await witnessOf(code) };
}

export async function witnessOf(c: SealedCode): Promise<string> {
  const text = ["queryguard/witness/v1", c.zoneId, c.slot, c.code, c.salt].join("\n");
  return toBase64url(await sha256(new TextEncoder().encode(text)));
}

// The witness of a batch without a code: random, and it opens to nothing.
export const blankWitness = () => toBase64url(randomBytes(32));

export function codeInWindow(slot: number, w: Window): boolean {
  return slot * SLOT_SECONDS <= w.tEnd && (slot + 1) * SLOT_SECONDS > w.tStart;
}

// Whether an opened code is one this zone's site made in the time asked about, and the
// batch holds it: its witness opens to the code, and it ends when the code was new. The
// server also checks when the batch arrived, and that it came before the question; whoever
// checks an answer later has only the server's word for those.
export async function codeHolds(zone: { zoneId: string; siteKey?: string }, w: Window, o: OpenedCode, batch: { witness: string; tTo: number }): Promise<boolean> {
  const code = { zoneId: zone.zoneId, slot: o.slot, code: o.code };
  const made = o.slot * SLOT_SECONDS;
  if (zone.siteKey === undefined || !codeInWindow(o.slot, w)) return false;
  if (batch.tTo < made - CLOCK_SECONDS || batch.tTo > made + CODE_ARRIVAL_SECONDS + CLOCK_SECONDS) return false;
  return (await witnessOf({ ...code, salt: o.salt })) === batch.witness && (await isSiteCode(zone.siteKey, code));
}
