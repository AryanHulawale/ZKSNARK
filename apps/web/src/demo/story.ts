// The demo's story: a college with a hall, ten people with phones, and what of it goes into
// the server's rules. It stands on an open ground in Mumbai, away from where the maps open.

import { squareAround, type Draft } from "#core/draft.ts";
import { offsetMetres, widthOf, type Shape } from "#core/geo.ts";
import { MAX_RADIUS_METRES, sameName, snapToGrid, type Policy, type RegisteredZone } from "#core/registry.ts";

export const VERIFIER_ID = "demo-college";
export const VERIFIER_NAME = "Demo attendance desk";
export const ORGANISATION = "Demo College";
export const PURPOSE = "Attendance";
export const BEEN_SECONDS = 15 * 60; // how long everyone has been where they are when the demo starts

const HALL_ID = "demo-hall";
const CAMPUS_ID = "demo-campus";
const CENTRE = { lat: 18.939, lon: 72.833 }; // Azad Maidan
const APPROVED_SECONDS = 180 * 86_400;
const RENEW_SECONDS = 60 * 86_400; // approve it afresh when less than this is left

// ---------------- the rules ----------------

const campusRadius = (hall: Shape) => Math.min(2 * hall.radiusMetres, MAX_RADIUS_METRES);

// A square hall and a round campus, as small as the admin's limits allow.
export function demoZones(policy: Policy): { hall: RegisteredZone; campus: RegisteredZone } {
  const centre = snapToGrid(CENTRE.lat, CENTRE.lon, policy.gridStep);
  const hall = squareAround({ ...centre, radiusMetres: Math.max(100, policy.minRadiusMetres) }, policy.gridStep);
  return {
    hall: { ...hall, zoneId: HALL_ID, name: "Demo hall" },
    campus: { ...centre, radiusMetres: campusRadius(hall), zoneId: CAMPUS_ID, name: "Demo campus" },
  };
}

export const hasDemo = (draft: Pick<Draft, "zones" | "verifiers">) =>
  draft.zones.some((z) => z.zoneId === HALL_ID || z.zoneId === CAMPUS_ID) || draft.verifiers.some((v) => v.verifierId === VERIFIER_ID);

export function withoutDemo(draft: Draft): Draft {
  return {
    ...draft,
    zones: draft.zones.filter((z) => z.zoneId !== HALL_ID && z.zoneId !== CAMPUS_ID),
    verifiers: draft.verifiers.filter((v) => v.verifierId !== VERIFIER_ID),
  };
}

export function withDemo(draft: Draft, publicKey: string, now: number): Draft {
  const rest = withoutDemo(draft);
  const { hall, campus } = demoZones(draft.policy);
  const before = draft.verifiers.find((v) => v.verifierId === VERIFIER_ID);
  const lasts = before !== undefined && before.publicKey === publicKey && before.expiresAt > now + RENEW_SECONDS;
  const organisation = rest.verifiers.find((v) => sameName(v.organisation, ORGANISATION))?.organisation ?? ORGANISATION;
  const college = { verifierId: VERIFIER_ID, name: VERIFIER_NAME, organisation, purposes: [PURPOSE], publicKey, expiresAt: lasts ? before.expiresAt : now + APPROVED_SECONDS };
  return { ...rest, zones: [...rest.zones, hall, campus], verifiers: [...rest.verifiers, college] };
}

// ---------------- the people ----------------

export type Person = {
  name: string;
  where: "hall" | "campus" | "away";
  spot: [east: number, north: number]; // from the middle of the hall; see spotOf() for how far 1 is
  about: string;
  hidesHall?: boolean;
  fakes?: boolean; // its phone was kilometres away until halfway through
};

const IN_THE_HALL = "in the hall";

export const PEOPLE: Person[] = [
  { name: "Asha", where: "hall", spot: [0.3, 0.55], about: IN_THE_HALL },
  { name: "Bilal", where: "hall", spot: [-0.55, 0.2], about: IN_THE_HALL },
  { name: "Chitra", where: "hall", spot: [0.62, -0.5], about: IN_THE_HALL },
  { name: "Dev", where: "hall", spot: [-0.25, -0.62], about: IN_THE_HALL },
  { name: "Esha", where: "hall", spot: [-0.05, -0.08], about: IN_THE_HALL },
  { name: "Farhan", where: "hall", spot: [-0.62, 0.72], about: IN_THE_HALL },
  { name: "Gauri", where: "hall", spot: [0.72, 0.1], about: "in the hall, but told the phone to keep that place private", hidesHall: true },
  { name: "Harsh", where: "campus", spot: [-1.05, -0.6], about: "in the canteen, outside the hall" },
  { name: "Imran", where: "away", spot: [0.9, 0.55], about: "at home" },
  { name: "Jaya", where: "hall", spot: [0.3, -0.75], about: "at home, 6 km away, with a fake location in the hall", fakes: true },
];

const FAR_METRES = 6000;

// How far east and north of the middle of the hall someone is. For those in it, 1 is half its
// width; for those on the campus, the distance to the hall's farthest corner; for the rest,
// the radius of the campus. So they are where the story says in a hall of any size.
export function spotOf({ where, spot: [east, north] }: Person, size: { half: number; corner: number; campus: number }): [east: number, north: number] {
  const one = where === "hall" ? size.half : where === "campus" ? size.corner : size.campus;
  return [east * one, north * one];
}

// Where someone is, or, for whoever fakes it, was before.
export function placeOf(hall: Shape, person: Person, when: "now" | "before" = "now"): [lat: number, lon: number] {
  const unit = offsetMetres(hall, { lat: hall.lat + 0.001, lon: hall.lon + 0.001 }); // a thousandth of a degree, in metres
  const [east, north] = spotOf(person, { half: widthOf(hall) / 2, corner: hall.radiusMetres, campus: campusRadius(hall) });
  return [hall.lat + (0.001 * (north + (when === "before" ? FAR_METRES : 0))) / unit.y, hall.lon + (0.001 * east) / unit.x];
}
