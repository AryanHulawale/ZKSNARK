// The limits by name, and what an edition of the rules would change, in words.

import type { Change, PolicyValue } from "#core/draft.ts";
import type { Policy } from "#core/registry.ts";
import { day, metres, plural } from "./format.ts";
import type { IconName } from "./icons.ts";

export const POLICY_NAMES: Record<keyof Policy, string> = {
  gridStep: "Grid spacing",
  minRadiusMetres: "Smallest zone",
  budget: "Questions a day",
  narrowestMetres: "Closest placing",
  pooledMetres: "All together",
  refusals: "Refusals",
  keepDays: "Answers kept",
  phoneDays: "Phones remember",
  acceptLate: "Late records",
};

const METRES_PER_DEGREE = 111_000; // of latitude
export const gridText = (step: number) => `${step / 1e6}°, about ${Math.round((step / 1e6) * METRES_PER_DEGREE)} m`;

export function policyValue(field: keyof Policy, value: PolicyValue): string {
  if (field === "refusals") return value === "uniform" ? "read as no proof" : "say why";
  if (field === "budget") return `${value}`;
  if (field === "gridStep") return gridText(Number(value));
  if (field === "keepDays" || field === "phoneDays") return plural(Number(value), "day");
  if (field === "acceptLate") return value ? "taken and marked" : "refused";
  return field === "pooledMetres" && value === 0 ? "no limit" : metres(Number(value));
}

export type Listed = { icon: IconName; text: string };

const KIND_ICONS: Record<string, IconName> = { added: "plus", removed: "minus", changed: "edit" };

export function listed(c: Change): Listed {
  if (c.what === "policy") return { icon: "limits", text: `${POLICY_NAMES[c.field]} from ${policyValue(c.field, c.from)} to ${policyValue(c.field, c.to)}` };
  if (c.what === "about") return { icon: "info", text: c.to ? `Who runs this: ${[c.to.name, c.to.contact].filter(Boolean).join(", ")}${c.to.notice ? ", with a notice" : ""}` : "Who runs this left out" };
  const icon = KIND_ICONS[c.kind] ?? "edit";
  if (c.what === "zone") return { icon, text: `${c.item.name} ${c.kind}` };
  if (c.kind === "removed") return { icon, text: `${c.item.name} no longer approved` };
  return { icon, text: `${c.item.name} approved until ${day(c.item.expiresAt)}, for ${c.item.purposes.join(", ")}` };
}
