// What a demo adds to the server's rules, and where its people are.

import { squareAround, type Draft } from "#core/draft.ts";
import { offsetMetres, widthOf, type Shape } from "#core/geo.ts";
import { MAX_CIRCLE_METRES, sameName, snapToGrid, type Policy, type RegisteredZone } from "#core/registry.ts";
import { SCENES, type Person, type Scene } from "./scenes.ts";

export const BEEN_SECONDS = 15 * 60; // how long everyone has been where they are when a demo starts
export const MOVED_IN_SECONDS = 30; // between the last reading at an earlier place and the first where they are now

const APPROVED_SECONDS = 180 * 86_400;
const RENEW_SECONDS = 60 * 86_400; // approve it afresh when less than this is left

// ---------------- the rules ----------------

const EVERY = Object.values(SCENES);
const ZONES = new Set(EVERY.flatMap((s) => [s.inner.id, s.outer.id]));
const VERIFIERS = new Set(EVERY.map((s) => s.verifierId));

const outerRadius = (inner: Shape) => Math.min(2 * inner.radiusMetres, MAX_CIRCLE_METRES);

// A square place, and a round one about it, as small as the admin's limits allow.
export function demoZones({ inner: place, outer: around, centre, metres = 100 }: Scene, policy: Policy): { inner: RegisteredZone; outer: RegisteredZone } {
  const middle = snapToGrid(centre.lat, centre.lon, policy.gridStep);
  const inner = squareAround({ ...middle, radiusMetres: Math.max(metres, policy.minRadiusMetres) }, policy.gridStep);
  return {
    inner: { ...inner, zoneId: place.id, name: place.name },
    outer: { ...middle, radiusMetres: outerRadius(inner), zoneId: around.id, name: around.name },
  };
}

export const hasDemo = (draft: Pick<Draft, "zones" | "verifiers">) => draft.zones.some((z) => ZONES.has(z.zoneId)) || draft.verifiers.some((v) => VERIFIERS.has(v.verifierId));

export function withoutDemo(draft: Draft): Draft {
  return { ...draft, zones: draft.zones.filter((z) => !ZONES.has(z.zoneId)), verifiers: draft.verifiers.filter((v) => !VERIFIERS.has(v.verifierId)) };
}

// One demo is in the rules at a time.
export function withDemo(draft: Draft, scene: Scene, publicKey: string, now: number): Draft {
  const { verifierId, desk: name, purpose } = scene;
  const rest = withoutDemo(draft);
  const { inner, outer } = demoZones(scene, draft.policy);
  const before = draft.verifiers.find((v) => v.verifierId === verifierId);
  const lasts = before !== undefined && before.publicKey === publicKey && before.expiresAt > now + RENEW_SECONDS;
  const organisation = rest.verifiers.find((v) => sameName(v.organisation, scene.organisation))?.organisation ?? scene.organisation;
  const desk = { verifierId, name, organisation, purposes: [purpose], publicKey, expiresAt: lasts ? before.expiresAt : now + APPROVED_SECONDS };
  return { ...rest, zones: [...rest.zones, inner, outer], verifiers: [...rest.verifiers, desk] };
}

// ---------------- the people ----------------

// How far east and north of the middle of the inner place someone is. For those in it, 1 is
// half its width; for those near it, the distance to its farthest corner; for the rest, the
// radius of the outer one. So they are where the story says in a place of any size.
export function spotOf({ where, spot: [east, north] }: Person, size: { half: number; corner: number; outer: number }): [east: number, north: number] {
  const one = where === "in" ? size.half : where === "near" ? size.corner : size.outer;
  return [east * one, north * one];
}

const JUST_OUTSIDE_METRES = 50;
const FAR_METRES = 6000; // or twice as far as the outer place reaches, if that is more

// Where someone is, or was until halfway through the time before.
export function placeOf(inner: Shape, person: Person, when: "now" | "before" = "now"): [lat: number, lon: number] {
  const unit = offsetMetres(inner, { lat: inner.lat + 0.001, lon: inner.lon + 0.001 }); // a thousandth of a degree, in metres
  const size = { half: widthOf(inner) / 2, corner: inner.radiusMetres, outer: outerRadius(inner) };
  let [east, north] = spotOf(person, size);
  if (when === "before" && person.before === "far") north += Math.max(FAR_METRES, 2 * size.outer);
  if (when === "before" && person.before === "near") east = size.corner + JUST_OUTSIDE_METRES;
  return [inner.lat + (0.001 * north) / unit.y, inner.lon + (0.001 * east) / unit.x];
}
