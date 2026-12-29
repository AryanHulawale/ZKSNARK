// The addresses in the server's description of its API, in groups, and the ones that a few
// letters find.

import type { Schema } from "./fields.ts";

type Content = Record<string, { schema: Schema; example?: unknown }>;
type Described = {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  security: Record<string, string[]>[];
  parameters?: { name: string; in: string; required: boolean; description: string; schema: Schema }[];
  requestBody?: { content: Content };
  responses: Record<string, { description: string; content?: Content }>;
};
export type Doc = {
  tags: { name: string; description: string }[];
  paths: Record<string, Partial<Record<"get" | "post" | "put" | "delete", Described>>>;
  components: { schemas: Record<string, Schema>; securitySchemes: Record<string, { description?: string }> };
};
export type Operation = Described & { method: string; path: string };
export type Group = { name: string; says: string; operations: Operation[] };

export function groupsOf({ tags, paths }: Doc, typed: string): Group[] {
  const wanted = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const all = Object.entries(paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, o]): Operation => ({ ...o, method: method.toUpperCase(), path })));
  const found = all.filter((o) => {
    const text = `${o.method} ${o.path} ${o.operationId} ${o.summary}`.toLowerCase();
    return wanted.every((word) => text.includes(word));
  });
  return tags.map(({ name, description }) => ({ name, says: description, operations: found.filter((o) => o.tags.includes(name)) })).filter((group) => group.operations.length > 0);
}
