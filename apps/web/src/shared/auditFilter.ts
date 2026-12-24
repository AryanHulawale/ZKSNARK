// Narrowing the audit log to one kind of entry, and to words in what it says.

import type { AuditEntry } from "#core/audit.ts";

export const LOG_KINDS = [
  ["all", "Everything"],
  ["questions", "Questions and answers"],
  ["permissions", "Permissions"],
  ["rules", "Rules"],
] as const;
export type LogKind = (typeof LOG_KINDS)[number][0];

const KIND: Partial<Record<string, LogKind>> = {
  authorizer: "rules",
  registry: "rules",
  consent: "permissions",
  erasure: "permissions",
  question: "questions",
  refusal: "questions",
  answer: "questions",
  headcount: "questions",
  counted: "questions",
};

export const kindOf = (type: string): LogKind => KIND[type] ?? "all";

export function matching(entries: AuditEntry[], kind: LogKind, typed: string, textOf: (entry: AuditEntry) => string): AuditEntry[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (kind !== "all" && kindOf(e.type) !== kind) return false;
    if (words.length === 0) return true;
    const text = textOf(e).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
