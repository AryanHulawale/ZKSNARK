// The signed registry (phase 5): the authorizer's rules for everyone.
//
// One document holds the zones that may be asked about, the verifiers allowed to ask,
// each with the public key that signs its questions, and the limits QueryGuard applies.
// The authorizer signs the whole of it with one signature. Each edition has the next
// version number, so a server can't bring back an old one, and taking a verifier or a
// zone away means publishing an edition without it.
//
// The server, every phone and the dashboard check the signature and the registry's own
// rules for themselves, so an edition with an undersized or off-grid zone is refused
// everywhere, even though the authorizer signed it.

import { verifySignature, type DeviceKeys } from "./device.ts";
import { areaOf, contains, offsetMetres, sameShape, shapeText, shapeWith, widthOf, type Shape } from "./geo.ts";

export type Refusals = "explained" | "uniform";

export type Policy = {
  gridStep: number; // millionths of a degree between grid lines; zones are centred on the crossings, or have their corners there
  minRadiusMetres: number; // no zone is smaller
  budget: number; // questions one organisation may ask one phone in any 24 hours
  narrowestMetres: number; // one organisation's answers together may not place a phone in less area than a circle of this radius
  pooledMetres: number; // the same for the answers of all organisations together; 0 sets no such limit
  refusals: Refusals; // say why QueryGuard refused, or let every refusal read as "no proof"
  // Editions from before these three say nothing about them, and mean what fullPolicy() says.
  keepDays?: number; // how long the server keeps an answer
  phoneDays?: number; // how far back phones remember, and so can answer
  acceptLate?: boolean; // whether a batch counts that comes more than ten minutes after its last reading (integrity.ts)
};

// Who runs this and how to reach them, for the owners of the phones, with whatever else they
// should be told.
export type About = { name: string; contact: string; notice?: string };

// With a `siteKey`, a proof that a phone was inside the zone counts only with a code from
// the site's own screen, signed with that key (siteCode.ts).
export type RegisteredZone = Shape & { zoneId: string; name: string; siteKey?: string };

// What lets a verifier ask: its key, until `expiresAt`, and what it may ask for. The
// budget and the overlap tracking count an organisation's verifiers together.
export type Credential = { verifierId: string; name: string; organisation: string; purposes: string[]; publicKey: string; expiresAt: number };

// `logKey` is the key the server signs its audit log with (log.ts), so that phones and
// verifiers know whose word they hold it to. Editions from before there was one name none.
export type Registry = { version: number; issuedAt: number; policy: Policy; zones: RegisteredZone[]; verifiers: Credential[]; logKey?: string; about?: About };
export type SignedRegistry = Registry & { signature: string };

// 0.001° is about 111 m of latitude. A 100 m radius is a zone 200 m across.
export const DEFAULT_POLICY: Policy = { gridStep: 1000, minRadiusMetres: 100, budget: 10, narrowestMetres: 100, pooledMetres: 50, refusals: "explained" };

// A policy with everything it leaves out. Records of access have to be kept for a year.
export function fullPolicy(p: Policy): Required<Policy> {
  return { ...p, keepDays: p.keepDays ?? 365, phoneDays: p.phoneDays ?? 1, acceptLate: p.acceptLate ?? false };
}

export const GRID_STEPS = [500, 1000, 2000, 5000, 10_000] as const;
export const POLICY_BOUNDS = {
  minRadiusMetres: { min: 50, max: 2000 },
  budget: { min: 1, max: 200 },
  narrowestMetres: { min: 10 },
  pooledMetres: { min: 10 },
  keepDays: { min: 7, max: 3650 },
  phoneDays: { min: 1, max: 7 },
} as const;
export const ABOUT_LENGTH = { name: 80, contact: 200, notice: 1000 } as const;
// How far a zone may reach from its middle. The circuit measures on a flat map, which drifts:
// at 50 km a circle's edge can be some 100 m off, or 500 m far from the equator. A shape's
// edges don't drift, and the circuit has room for 1,100 km.
export const MAX_CIRCLE_METRES = 50_000;
export const MAX_SHAPE_METRES = 1_000_000;
export const MAX_PURPOSES = 6;
export const MAX_ZONES = 2000;
export const MAX_VERIFIERS = 1000;
export const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

const micro = (degrees: number) => Math.round(degrees * 1_000_000);

// The exact text the authorizer signs. Names are written as JSON, so no text in one can
// pass for another field. What came later is only there if it is used, so that the editions
// from before still check out.
export function registryMessage(r: Registry): string {
  const p = r.policy;
  const times = [p.keepDays, p.phoneDays, p.acceptLate];
  return [
    "queryguard/registry/v2",
    r.version,
    r.issuedAt,
    JSON.stringify([p.gridStep, p.minRadiusMetres, p.budget, p.narrowestMetres, p.pooledMetres, p.refusals, ...(times.some((t) => t !== undefined) ? times.map((t) => t ?? null) : [])]),
    JSON.stringify(r.zones.map((z) => [z.zoneId, z.name, shapeText(z), z.siteKey ?? null])),
    JSON.stringify(r.verifiers.map((v) => [v.verifierId, v.name, v.organisation, v.purposes, v.publicKey, v.expiresAt])),
    ...(r.logKey === undefined && r.about === undefined ? [] : [r.logKey ?? ""]),
    ...(r.about === undefined ? [] : [JSON.stringify([r.about.name, r.about.contact, r.about.notice ?? null])]),
  ].join("\n");
}

export async function signRegistry(keys: Pick<DeviceKeys, "sign">, r: Registry): Promise<SignedRegistry> {
  const { version, issuedAt, policy, zones, verifiers, logKey, about } = r;
  const rest = { ...(logKey === undefined ? {} : { logKey }), ...(about === undefined ? {} : { about }) };
  return { version, issuedAt, policy, zones, verifiers, ...rest, signature: await keys.sign(registryMessage(r)) };
}

// Signed by this authorizer, and sound by the registry's own rules.
export async function verifyRegistry(authorizer: string, r: SignedRegistry): Promise<boolean> {
  return registryProblem(r) === undefined && (await verifySignature(authorizer, registryMessage(r), r.signature));
}

const wholeNumber = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const isLine = (v: unknown, most: number) => typeof v === "string" && v.trim() !== "" && v.length <= most && !/\p{Cc}/u.test(v);
export const isName = (v: unknown) => isLine(v, 80);
const isSlug = (v: unknown) => typeof v === "string" && SLUG.test(v);
const isKey = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{87}$/.test(v);

// What is wrong with a registry, in words for the person publishing it; undefined if
// nothing is. Never throws, whatever it is given.
export function registryProblem(r: Registry): string | undefined {
  try {
    return firstProblem(r);
  } catch {
    return "The registry is malformed.";
  }
}

function firstProblem(r: Registry): string | undefined {
  if (!wholeNumber(r.version, 1)) return "The version must be a whole number from 1.";
  if (!wholeNumber(r.issuedAt, 0)) return "The time it was issued isn't valid.";
  if (r.logKey !== undefined && !isKey(r.logKey)) return "The key of the server's log isn't a valid public key.";
  return policyProblem(r.policy) ?? aboutProblem(r.about) ?? zonesProblem(r.zones, r.policy) ?? verifiersProblem(r.verifiers);
}

function policyProblem(p: Policy): string | undefined {
  const { minRadiusMetres: radius, budget } = POLICY_BOUNDS;
  if (!(GRID_STEPS as readonly number[]).includes(p.gridStep)) return "That grid spacing isn't one of the choices.";
  if (!wholeNumber(p.minRadiusMetres, radius.min, radius.max)) {
    return `The smallest zone's radius must be a whole number of metres from ${radius.min} to ${radius.max}.`;
  }
  if (!wholeNumber(p.budget, budget.min, budget.max)) return `The number of questions a day must be from ${budget.min} to ${budget.max}.`;
  if (!wholeNumber(p.narrowestMetres, POLICY_BOUNDS.narrowestMetres.min, p.minRadiusMetres)) {
    return `The narrowest area must be a whole number of metres from ${POLICY_BOUNDS.narrowestMetres.min} to the smallest zone's radius, ${p.minRadiusMetres}.`;
  }
  if (p.pooledMetres !== 0 && !wholeNumber(p.pooledMetres, POLICY_BOUNDS.pooledMetres.min, p.narrowestMetres)) {
    return `The limit for all organisations together must be 0 (none), or a whole number of metres from ${POLICY_BOUNDS.pooledMetres.min} to the limit for one, ${p.narrowestMetres}.`;
  }
  if (p.refusals !== "explained" && p.refusals !== "uniform") return "The refusals setting isn't one of the choices.";
  const { keepDays, phoneDays } = POLICY_BOUNDS;
  if (p.keepDays !== undefined && !wholeNumber(p.keepDays, keepDays.min, keepDays.max)) {
    return `The time answers are kept must be a whole number of days from ${keepDays.min} to ${keepDays.max}.`;
  }
  if (p.phoneDays !== undefined && !wholeNumber(p.phoneDays, phoneDays.min, phoneDays.max)) {
    return `The time phones remember must be a whole number of days from ${phoneDays.min} to ${phoneDays.max}.`;
  }
  if (p.acceptLate !== undefined && typeof p.acceptLate !== "boolean") return "The setting for records that arrive late must be on or off.";
  return undefined;
}

function aboutProblem(about: About | undefined): string | undefined {
  if (about === undefined) return undefined;
  const { name, contact, notice } = about;
  if (!isLine(name, ABOUT_LENGTH.name)) return `The name of who runs this must have 1-${ABOUT_LENGTH.name} characters, on one line.`;
  if (!isLine(contact, ABOUT_LENGTH.contact)) return `How to reach them must have 1-${ABOUT_LENGTH.contact} characters, on one line.`;
  const fine = notice === undefined || (typeof notice === "string" && notice.trim() !== "" && notice.length <= ABOUT_LENGTH.notice && !/[^\P{Cc}\n]/u.test(notice));
  return fine ? undefined : `The notice for the phones' owners must have 1-${ABOUT_LENGTH.notice.toLocaleString("en")} characters.`;
}

function zonesProblem(zones: RegisteredZone[], p: Policy): string | undefined {
  if (zones.length > MAX_ZONES) return `There are ${zones.length} zones. A registry holds ${MAX_ZONES} at most.`;
  const ids = new Set<string>();
  const areas = new Map<string, string>();
  for (const z of zones) {
    if (!isSlug(z.zoneId)) return `A zone id must be 3-40 lowercase letters, digits and inner dashes: ${JSON.stringify(z.zoneId)}.`;
    if (ids.has(z.zoneId)) return `The zone id ${z.zoneId} is used twice.`;
    ids.add(z.zoneId);
    if (!isName(z.name)) return `Zone ${z.zoneId} needs a name of 1-80 characters.`;
    if (!(Math.abs(z.lat) <= 90 && Math.abs(z.lon) <= 180)) return `${z.name} has coordinates that aren't on the map.`;
    const problem = z.corners === undefined ? circleProblem(z, p) : shapeProblem(z, p);
    if (problem) return problem;
    if (z.siteKey !== undefined && !isKey(z.siteKey)) return `${z.name} has a site key that isn't a valid public key.`;
    const area = shapeText(z); // an answer names its zone by its area
    if (areas.has(area)) return `${areas.get(area)} and ${z.name} cover exactly the same area.`;
    areas.set(area, z.name);
  }
  return undefined;
}

const onGrid = (p: Policy, at: { lat: number; lon: number }) => micro(at.lat) % p.gridStep === 0 && micro(at.lon) % p.gridStep === 0;

function circleProblem(z: RegisteredZone, p: Policy): string | undefined {
  if (!onGrid(p, z)) return `${z.name} isn't centred on a grid crossing.`;
  if (!Number.isInteger(z.radiusMetres)) return `The radius of ${z.name} must be a whole number of metres.`;
  if (z.radiusMetres < p.minRadiusMetres) return `${z.name} is smaller than the smallest zone allowed, ${p.minRadiusMetres} m in radius.`;
  if (z.radiusMetres > MAX_CIRCLE_METRES) return `${z.name} is larger than ${MAX_CIRCLE_METRES / 1000} km in radius. Make it a shape instead.`;
  return undefined;
}

// A shape must be written the one way shapeWith() writes it, or two parties could see two
// different areas. It may not be smaller than the smallest circle, nor thinner than half
// of it is wide: a long thin strip has the area, but tells much more in one direction.
function shapeProblem(z: RegisteredZone, p: Policy): string | undefined {
  const corners = z.corners!;
  if (!isOwnOutline(z)) return `${z.name} isn't a proper shape: 3 to 8 corners, none inside the others.`;
  if (!corners.every((c) => onGrid(p, c))) return `${z.name} has a corner that isn't on a grid crossing.`;
  if (areaOf(z) < Math.PI * p.minRadiusMetres ** 2) return `${z.name} is smaller than the smallest zone allowed, a circle of ${p.minRadiusMetres} m in radius.`;
  if (widthOf(z) < p.minRadiusMetres) return `${z.name} is too narrow: it must be at least ${p.minRadiusMetres} m across everywhere.`;
  if (z.radiusMetres > MAX_SHAPE_METRES) return `${z.name} reaches further than ${MAX_SHAPE_METRES / 1000} km from its middle.`;
  return undefined;
}

function isOwnOutline(z: Shape): boolean {
  try {
    const written = shapeWith(z.corners!);
    return sameShape(written, z) && JSON.stringify(written.corners) === JSON.stringify(z.corners);
  } catch {
    return false;
  }
}

function verifiersProblem(verifiers: Credential[]): string | undefined {
  if (verifiers.length > MAX_VERIFIERS) return `There are ${verifiers.length} verifiers. A registry holds ${MAX_VERIFIERS} at most.`;
  const ids = new Set<string>();
  const organisations = new Map<string, string>();
  for (const v of verifiers) {
    if (!isSlug(v.verifierId)) return `A verifier id must be 3-40 lowercase letters, digits and inner dashes: ${JSON.stringify(v.verifierId)}.`;
    if (ids.has(v.verifierId)) return `The verifier id ${v.verifierId} is used twice.`;
    ids.add(v.verifierId);
    if (!isName(v.name)) return `Verifier ${v.verifierId} needs a name of 1-80 characters.`;
    if (!isName(v.organisation)) return `Verifier ${v.verifierId} needs an organisation of 1-80 characters.`;
    // Limits are counted per organisation, so a second spelling would get limits of its own.
    const spelled = organisations.get(folded(v.organisation));
    if (spelled !== undefined && spelled !== v.organisation) {
      return `Two spellings of one organisation: ${JSON.stringify(spelled)} and ${JSON.stringify(v.organisation)}.`;
    }
    organisations.set(folded(v.organisation), v.organisation);
    if (!arePurposes(v.purposes)) return `${v.name} needs 1 to ${MAX_PURPOSES} purposes, each 1-80 characters on one line, none twice.`;
    if (!isKey(v.publicKey)) return `The key of ${v.name} isn't a valid public key.`;
    if (!wholeNumber(v.expiresAt, 0)) return `The time ${v.name} expires isn't valid.`;
  }
  return undefined;
}

function arePurposes(v: unknown): v is string[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_PURPOSES || !v.every(isName)) return false;
  return new Set(v.map(folded)).size === v.length;
}

const folded = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

// Whether two names differ only in spacing and capitals.
export const sameName = (a: string, b: string) => folded(a) === folded(b);

// The registered zone that is exactly this area.
export function zoneOf(r: Pick<Registry, "zones">, area: Shape): RegisteredZone | undefined {
  return r.zones.find((z) => sameShape(z, area));
}

// The registered zones that contain all of an area, smallest first. A registered zone
// covers itself, and comes first.
export function zonesCovering(r: Pick<Registry, "zones">, area: Shape): RegisteredZone[] {
  const away = (z: Shape) => {
    const { x, y } = offsetMetres(z, area);
    return Math.hypot(x, y);
  };
  return r.zones
    .filter((z) => contains(z, area))
    .sort((a, b) => areaOf(a) - areaOf(b) || away(a) - away(b) || (a.zoneId < b.zoneId ? -1 : 1));
}

// A verifier's credential, if the registry has one that hasn't expired.
export function credentialFor(r: Pick<Registry, "verifiers">, verifierId: string, now: number): Credential | undefined {
  return r.verifiers.find((v) => v.verifierId === verifierId && now < v.expiresAt);
}

// How much of its budget an organisation has used on one phone, from the times of its
// questions. `nextAt` is when a used-up budget allows another question. The phone and the
// server both count this way.
export type Usage = { used: number; budget: number; nextAt: number | null };
export const BUDGET_SECONDS = 24 * 3600;

export function usageOf(times: readonly number[], budget: number, now: number): Usage {
  const counted = times.filter((t) => t > now - BUDGET_SECONDS).sort((a, b) => a - b);
  const used = counted.length;
  return { used, budget, nextAt: budget > 0 && used >= budget ? counted[used - budget] + BUDGET_SECONDS : null };
}

// The grid crossing nearest to a point.
export function snapToGrid(lat: number, lon: number, gridStep: number): { lat: number; lon: number } {
  const snap = (degrees: number) => (Math.round(micro(degrees) / gridStep) * gridStep) / 1_000_000;
  return { lat: snap(lat), lon: snap(lon) };
}
