// The next edition of the registry while the authorizer is still working on it (phase 5).
// The admin console edits a draft freely and publishes it whole; until then nothing in it
// counts.

import { MAX_CORNERS, offsetMetres, placedAround, sameShape, shapeWith, type Circle, type Corner, type Shape } from "./geo.ts";
import { DEFAULT_POLICY, sameName, snapToGrid, type Credential, type Policy, type RegisteredZone, type Registry } from "./registry.ts";

export type Draft = Pick<Registry, "policy" | "zones" | "verifiers">;

// What the console starts from: the edition in force. A new authorizer has none, and
// starts from the zones and limits of the one before. Not from its verifiers: approving a
// key vouches for it, so each has to be approved again by the new one.
export function draftFrom(published: Registry | null, superseded: Registry | null): Draft {
  if (published) return { policy: published.policy, zones: published.zones, verifiers: published.verifiers };
  return { policy: superseded?.policy ?? DEFAULT_POLICY, zones: superseded?.zones ?? [], verifiers: [] };
}

// The draft as the edition after number `last`, ready to sign, naming the key of the
// server's log.
export function nextEdition(draft: Draft, last: number, now: number, logKey?: string): Registry {
  return { version: last + 1, issuedAt: now, policy: draft.policy, zones: draft.zones, verifiers: draft.verifiers, ...(logKey && { logKey }) };
}

type Kind = "added" | "changed" | "removed";
export type Change =
  | { what: "zone"; kind: Kind; item: RegisteredZone }
  | { what: "verifier"; kind: Kind; item: Credential }
  | { what: "policy"; field: keyof Policy; from: Policy[keyof Policy]; to: Policy[keyof Policy] };

const POLICY_FIELDS = ["gridStep", "minRadiusMetres", "budget", "narrowestMetres", "pooledMetres", "refusals"] as const;
const zoneText = (z: RegisteredZone) => JSON.stringify([z.name, z.lat, z.lon, z.radiusMetres, z.corners?.map((c) => [c.lat, c.lon]), z.siteKey]);
const credentialText = (v: Credential) => JSON.stringify([v.name, v.organisation, v.purposes, v.publicKey, v.expiresAt]);
export const sameCredential = (a: Credential, b: Credential | undefined) => b !== undefined && credentialText(a) === credentialText(b);

// Everything publishing the draft would change, for the authorizer to read first.
export function changesBetween(before: Draft, after: Draft): Change[] {
  return [
    ...listed(before.zones, after.zones, (z) => z.zoneId, zoneText).map((c) => ({ what: "zone" as const, ...c })),
    ...listed(before.verifiers, after.verifiers, (v) => v.verifierId, credentialText).map((c) => ({ what: "verifier" as const, ...c })),
    ...POLICY_FIELDS.filter((field) => before.policy[field] !== after.policy[field]).map((field) => ({
      what: "policy" as const,
      field,
      from: before.policy[field],
      to: after.policy[field],
    })),
  ];
}

function listed<T>(before: T[], after: T[], id: (item: T) => string, text: (item: T) => string): { kind: Kind; item: T }[] {
  const old = new Map(before.map((item) => [id(item), text(item)]));
  const kept = new Set(after.map(id));
  return [
    ...after.filter((item) => old.get(id(item)) !== text(item)).map((item) => ({ kind: old.has(id(item)) ? ("changed" as const) : ("added" as const), item })),
    ...before.filter((item) => !kept.has(id(item))).map((item) => ({ kind: "removed" as const, item })),
  ];
}

// An id for something new, from its name: "Gateway of India" -> "gateway-of-india". A name
// with too few Latin letters gets one from `kind` ("zone" or "verifier").
export function idFrom(name: string, taken: readonly string[], kind: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = (plain.length >= 3 ? plain : `${kind}-${plain}`).slice(0, 36).replace(/-+$/, ""); // room for a number
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

// The zones on a new grid: each centre, or each corner, moves to the nearest crossing. A
// shape too small for the new grid stays as it is, for the rules to say so.
export function snapZones(zones: readonly RegisteredZone[], gridStep: number): RegisteredZone[] {
  return zones.map((z) => {
    if (!z.corners) return { ...z, ...snapToGrid(z.lat, z.lon, gridStep) };
    try {
      return { ...z, ...shapeWith(z.corners.map((c) => snapToGrid(c.lat, c.lon, gridStep))) };
    } catch {
      return z;
    }
  });
}

// ---------------- drawing a zone ----------------

// A square with its corners on grid crossings, around all of a circle.
export function squareAround(circle: Circle, gridStep: number): Shape {
  const centre = snapToGrid(circle.lat, circle.lon, gridStep);
  const step = gridStep / 1_000_000;
  const cell = offsetMetres(centre, { lat: centre.lat + step, lon: centre.lon + step });
  const [north, east] = [Math.ceil(circle.radiusMetres / cell.y) * step, Math.ceil(circle.radiusMetres / cell.x) * step];
  const corner = (n: number, e: number) => snapToGrid(centre.lat + n * north, centre.lon + e * east, gridStep);
  return shapeWith([corner(-1, -1), corner(-1, 1), corner(1, 1), corner(1, -1)]);
}

// A circle centred on a grid crossing, around all of a shape.
export function circleAround(shape: Shape, gridStep: number): Circle {
  const centre = snapToGrid(shape.lat, shape.lon, gridStep);
  const farthest = Math.max(...placedAround(centre, shape.corners ?? []).map(({ x, y }) => Math.hypot(x, y)));
  return { ...centre, radiusMetres: Math.floor(farthest) + 1 };
}

// What a click on a grid crossing makes of a shape: a corner there is taken away, and
// anywhere outside, the shape stretches to it. A string says why nothing changes.
export function reshaped(shape: Shape, at: Corner): Shape | string {
  const corners = shape.corners ?? [];
  const same = (a: number, b: number) => Math.round(a * 1_000_000) === Math.round(b * 1_000_000);
  const others = corners.filter((c) => !same(c.lat, at.lat) || !same(c.lon, at.lon));
  const taken = others.length < corners.length;
  try {
    const next = shapeWith(taken ? others : [...corners, at]);
    return sameShape(next, shape) ? "That crossing is already inside the shape. Click one outside it, or one of its corners." : next;
  } catch {
    return taken ? "A shape needs three corners that aren't in a line." : `A shape has at most ${MAX_CORNERS} corners. Click one to take it away first.`;
  }
}

// Purposes as someone types them, with commas between.
export function purposesFrom(text: string): string[] {
  const purposes: string[] = [];
  for (const typed of text.split(",")) {
    const purpose = typed.trim().replace(/\s+/g, " ");
    if (purpose && !purposes.some((p) => sameName(p, purpose))) purposes.push(purpose);
  }
  return purposes;
}
