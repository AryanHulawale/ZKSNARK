// Words and numbers for people.

import { areaOf, type Shape } from "#core/geo.ts";
import type { HeadcountIgnored } from "#core/guard.ts";
import type { Finding, Level } from "#core/integrity.ts";
import type { RefusalReason, Window } from "#core/protocol.ts";
import { zoneOf, type RegisteredZone } from "#core/registry.ts";

const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const shortTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

// Unix seconds to a local time of day.
export const clock = (t: number) => time.format(new Date(t * 1000));
export const hourMinute = (t: number) => shortTime.format(new Date(t * 1000));
export const dayClock = (t: number) => dayTime.format(new Date(t * 1000));
export const day = (t: number) => date.format(new Date(t * 1000));

const two = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; // the local day, as 2026-12-29
export const isoDayText = (made: string) => (made ? day(new Date(`${made}T12:00`).getTime() / 1000) : "");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const capital = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
export const sentence = (words: string) => `${capital(words)}.`;
export const shortId = (id: string) => `${id.slice(0, 6)}…${id.slice(-4)}`;
export const coords = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

export function metres(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${Number((m / 1000).toFixed(m < 10_000 ? 1 : 0))} km`;
}

// An area as the circle it would fill: "240 m across".
export const across = (squareMetres: number) => `${metres(2 * Math.sqrt(squareMetres / Math.PI))} across`;
export const sizeText = (area: Shape) => across(areaOf(area));

// "30 Dec 2026, 09:00 to 17:30", and the other day too if it ends on one.
export function whenText({ tStart, tEnd }: Window): string {
  const [first, last] = [day(tStart), day(tEnd)];
  return `${first}, ${hourMinute(tStart)} to ${first === last ? "" : `${last}, `}${hourMinute(tEnd)}`;
}

// "45 s", "15 min", "1.5 h": whole minutes and hours where they fit.
export function duration(seconds: number): string {
  const tidy = (n: number) => `${Math.round(n * 10) / 10}`;
  if (seconds >= 3600) return `${tidy(seconds / 3600)} h`;
  return seconds % 60 === 0 || seconds > 120 ? `${tidy(seconds / 60)} min` : `${Math.round(seconds)} s`;
}

// How long something is kept: "24 hours", "3 days", "a year".
export function lasting(seconds: number): string {
  const days = Math.round(seconds / 86_400);
  if (days === 1) return "24 hours";
  if (days % 365 !== 0) return `${days} days`;
  return days === 365 ? "a year" : `${days / 365} years`;
}

// When a question wants the phone to have been there: at one moment, or in each of several
// equal parts of the time.
export function momentsText({ parts, tStart, tEnd }: { parts: number; tStart: number; tEnd: number }): string {
  const time = `from ${clock(tStart)} to ${clock(tEnd)}`;
  return parts === 1 ? `at some moment ${time}` : `in each of ${parts} stretches of ${duration((tEnd - tStart + 1) / parts)}, ${time}`;
}

// When a batch's readings are from, after "a batch".
export const spanText = ({ tFrom, tTo }: { tFrom: number; tTo: number }) => (tFrom === tTo ? `at ${clock(tFrom)}` : `from ${clock(tFrom)} to ${clock(tTo)}`);

export function areaText(a: Shape): string {
  if (!a.corners) return `the circle within ${metres(a.radiusMetres)} of ${coords(a.lat, a.lon)}`;
  return `the area with ${a.corners.length} corners around ${coords(a.lat, a.lon)}, about ${across(areaOf(a))}`;
}

// What a headcount counts, after "headcount of".
export function headcountText(h: Window & { zone: Shape }, zones: RegisteredZone[]): string {
  return `${zoneOf({ zones }, h.zone)?.name ?? areaText(h.zone)} from ${clock(h.tStart)} to ${clock(h.tEnd)}`;
}

// Great-circle distance in metres, worked out locally (nothing is sent anywhere).
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Why QueryGuard refused, after "because".
export const REFUSED: Record<RefusalReason, string> = {
  "over-budget": "this organisation's questions for the day are used up",
  "no-zone": "no registered zone contains that area",
  "too-narrow": "together with earlier answers it could place the phone too closely",
};

// Why QueryGuard ignored a question or a headcount, after "because".
export const IGNORED: Record<HeadcountIgnored, string> = {
  "no-rules": "this phone has no rules from an admin yet",
  "not-approved": "the admin hasn't approved this verifier, or the approval has run out",
  "wrong-purpose": "the admin hasn't approved this verifier to ask for that",
  "bad-signature": "this verifier's key didn't sign it for this phone",
  "not-allowed": "you don't let this verifier ask",
  stale: "it has run out, or its time doesn't fit this phone's clock",
  repeated: "this phone has already answered it",
  "no-zone": "it isn't about a zone in the rules",
  "bad-window": "it asks about a time that isn't over, or is too short or too long",
  "too-few-phones": "too few phones could be counted for yours to hide among",
  "over-budget": "this organisation's headcounts for the day are used up",
};

// The server's rule names, said plainly.
const REASONS: Record<string, string> = {
  "bad-code": "it may be mistyped, already used, or more than 15 minutes old",
  "no-authorizer": "this server has no admin yet",
  "not-next-version": "another edition was published in the meantime. Look through your changes again, then publish",
  "bad-nonce": "its random number was out of range",
  "no-rules": "the admin hasn't published any rules yet",
  "not-approved": "the admin hasn't approved this verifier, or the approval has run out",
  "wrong-purpose": "the admin hasn't approved this verifier to ask for that",
  "stale-question": "it was signed with the wrong time",
  "over-budget": "the organisation's questions about that phone for the day are used up",
  repeated: "it had already been asked",
  "unknown-zone": "the zone isn't in the rules any more",
  "no-phone": "no phone of theirs lets you ask",
  "too-late": "it was too late, as phones don't remember that time any more",
  "wrong-zone": "the zone doesn't contain the area asked about",
  "unknown-device": "the server doesn't know this phone",
  "bad-integrity": "its integrity counts weren't valid",
  "bad-signature": "the signature didn't match",
  "bad-number": "a number in it wasn't valid",
  "bad-span": "its times were invalid",
  "span-too-long": "it covered more than an hour",
  "from-the-future": "its readings were later than the server's clock",
  "committed-too-late": "it arrived later than the rules allow, which is 10 minutes after its last reading unless they say otherwise",
  "overlaps-earlier-batch": "it overlapped a batch already sent",
  "duplicate-root": "it had already been sent",
  "unknown-verifier": "that verifier doesn't exist",
  "stale-consent": "the phone's clock is off, or a newer choice was already made",
  "bad-invite": "the invitation isn't a whole one",
  "stale-request": "the phone's clock is off",
  "not-allowed": "the phone doesn't let this verifier ask",
  "bad-window": "the start time is after the end time, or the time is too short for that many parts",
  "unknown-query": "the question doesn't exist",
  "not-pending": "the question was already answered",
  expired: "the question had expired",
  "unknown-commitment": "the proof used a batch the server doesn't have",
  "committed-after-query": "the batch was sealed after the question was asked",
  "window-not-covered": "no sealed batch covers that time",
  "invalid-proof": "the proof didn't verify",
  "bad-address": "it isn't a whole web address, or there's a name or password in it",
  "not-https": "it has to begin with https://",
  "private-address": "it's inside a private network, and whoever runs the server hasn't allowed that",
};

export const reasonText = (reason: unknown) => (typeof reason === "string" && REASONS[reason]) || "the server gave no reason";

// The same for an anonymous headcount, where some of the limits are different.
const HEADCOUNT_REASONS: Record<string, string> = {
  "over-budget": "the organisation's headcounts for the day are used up",
  "bad-window": "the time must be over, and between 5 minutes and 24 hours long",
  "unknown-zone": "headcounts are only for the zones in the rules",
  "needs-code": "that zone counts only with a code from its screen, and a headcount can't check one",
  "too-few-phones": "too few phones could be counted for the number to stay anonymous",
  "too-many-batches": "that's more than one headcount can hold. Ask about a shorter time",
  "invalid-proof": "the proof didn't verify against the server's list",
  "unknown-headcount": "the headcount doesn't exist",
  expired: "the headcount had closed",
};

export const headcountReason = (reason: unknown) => (typeof reason === "string" && HEADCOUNT_REASONS[reason]) || reasonText(reason);

// What came of a webhook's message: the status another system answered with, or why it
// didn't get there.
const NOT_SENT: Record<string, string> = {
  "private-address": "The address leads into a private network. Whoever runs the server can allow that, with QG_HOOK_HOSTS.",
  "unknown-host": "There is no computer by that name.",
  certificate: "Its certificate isn't valid.",
  timeout: "It didn't answer in time.",
  unreachable: "Nothing answers there.",
};

export function hookResultText(result: string): string {
  if (NOT_SENT[result]) return NOT_SENT[result];
  if (/^2/.test(result)) return `It arrived (${result}).`;
  if (/^3/.test(result)) return `It was sent on to another address (${result}), and messages don't follow. Give the address it leads to.`;
  return result === "410" ? "The other system wants no more messages (410)." : `The other system answered with an error (${result}).`;
}

// The integrity rating, as the phone, the server and the verifier all work it out.
export const LEVEL: Record<Level, string> = { high: "High", medium: "Medium", low: "Low" };

export const FINDINGS: Record<Finding, string> = {
  jump: "a jump faster than any road speed",
  glide: "a move while the phone lay still",
  "too-precise": "fixes claiming better than 1 m",
  coarse: "coarse fixes, worse than 50 m",
  gaps: "gaps of over two minutes",
  "clock-off": "the clock was off",
  late: "sent late, after a time without a connection",
  simulated: "simulated readings",
};

// "a, b and c"
export function findingsText(findings: readonly Finding[]): string {
  const words = findings.map((f) => FINDINGS[f]);
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// "rated High", or "rated Medium (coarse fixes, worse than 50 m)"
export function ratedText(rating: { level: Level; findings: readonly Finding[] }): string {
  return `rated ${LEVEL[rating.level]}${rating.findings.length ? ` (${findingsText(rating.findings)})` : ""}`;
}
