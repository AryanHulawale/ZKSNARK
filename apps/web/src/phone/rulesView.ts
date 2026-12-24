// What the phone's screen shows of QueryGuard: the rules it keeps to, who may ask, how
// much of its budget each organisation has used, and how closely its answers can place
// this phone.

import type { GuardState, OwnersChoice, QueryGuard } from "#core/guard.ts";
import type { Credential, SignedRegistry, Usage } from "#core/registry.ts";

// Rules the server offers that this phone hasn't taken on, and why.
export type Offer = { why: "other-authorizer" | "older" | "invalid"; authorizer: string; version: number | null };

export type Organisation = {
  name: string;
  verifiers: Credential[];
  usage: Usage;
  placing: number; // m²; Infinity while its answers don't place the phone
};

export type Rules = {
  registry: SignedRegistry | null;
  authorizer: string | null;
  consents: Record<string, OwnersChoice>;
  organisations: Organisation[];
  unlisted: string[]; // verifiers the owner allows but the rules don't list any more
  pooled: number; // m²: how closely everybody's answers put together can place the phone
};

export const NO_RULES: Rules = { registry: null, authorizer: null, consents: {}, organisations: [], unlisted: [], pooled: Number.POSITIVE_INFINITY };

export function rulesOf(guard: QueryGuard, now: number): Rules {
  const { registry = null, authorizer = null, consents } = guard;
  const verifiers = registry?.verifiers ?? [];
  const names = [...new Set(verifiers.map((v) => v.organisation))].sort((a, b) => a.localeCompare(b));
  return {
    registry,
    authorizer,
    consents,
    organisations: names.map((name) => ({
      name,
      verifiers: verifiers.filter((v) => v.organisation === name),
      usage: guard.usage(name, now),
      placing: measure(guard, name, () => guard.placing(name)),
    })),
    pooled: measure(guard, null, () => guard.placingByAll()),
    unlisted: Object.keys(consents).filter((id) => consents[id].granted && !verifiers.some((v) => v.verifierId === id)),
  };
}

// Measuring takes a moment once there are many answers, and changes only with a new one.
const measured = new WeakMap<GuardState["told"], Map<string | null, number>>();

function measure(guard: QueryGuard, who: string | null, area: () => number): number {
  const { told } = guard.state;
  const areas = measured.get(told) ?? new Map<string | null, number>();
  measured.set(told, areas);
  if (!areas.has(who)) areas.set(who, area());
  return areas.get(who)!;
}
