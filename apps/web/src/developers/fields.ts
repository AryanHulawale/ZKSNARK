// What a request takes, or what an answer holds, as rows for a table: from its schema in
// the server's description of the API (/api/openapi.json).

export type Schema = {
  type?: string;
  description?: string;
  $ref?: string;
  const?: unknown;
  enum?: readonly unknown[];
  anyOf?: readonly Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  format?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
};

export type Word = { text: string; object?: string }; // `object`: the name of one that is described by itself
export type Row = { name: string; type: Word[]; optional: boolean; says?: string };

const LARGEST = 1_000_000; // a limit beyond it, as for times, says nothing to a reader
const number = (n: number) => n.toLocaleString("en");

// "1 to 12", "up to 80", or nothing.
function range(least = 0, most?: number): string {
  if (most === undefined || most > LARGEST) return "";
  return least > 1 || least < 0 ? `${number(least)} to ${number(most)}` : `up to ${number(most)}`;
}

const either = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words[0]);
const nameIn = (ref: string) => ref.split("/").at(-1)!;

export function typeOf(schema: Schema): Word[] {
  const { type, items } = schema;
  if (schema.$ref) return [{ text: nameIn(schema.$ref), object: nameIn(schema.$ref) }];
  if (schema.anyOf) return schema.anyOf.flatMap((one, i) => [...(i > 0 ? [{ text: " or " }] : []), ...typeOf(one)]);
  if (schema.enum) return [{ text: either(schema.enum.map((value) => JSON.stringify(value))) }];
  if ("const" in schema) return [{ text: JSON.stringify(schema.const) }];
  if (type === "array") {
    const many = range(schema.minItems, schema.maxItems);
    return [{ text: `list of ${many && `${many} `}` }, ...(items?.type === "object" ? [{ text: "objects" }] : typeOf(items ?? {}))];
  }
  if (type === "string") {
    const long = range(schema.minLength, schema.maxLength);
    return [{ text: schema.format === "binary" ? "a file" : long ? `text of ${long} characters` : "text" }];
  }
  if (type === "integer" || type === "number") {
    const { minimum, maximum } = schema;
    const said = minimum !== undefined && maximum !== undefined && maximum <= LARGEST ? ` from ${number(minimum)} to ${number(maximum)}` : "";
    return [{ text: `${type === "integer" ? "whole number" : "number"}${said}` }];
  }
  return [{ text: type === "boolean" ? "true or false" : (type ?? "anything") }];
}

// The fields of an object, each followed by the fields in it: "zone", "zone.lat", and
// "zones[].name" for what each of a list has.
export function rowsOf(schema: Schema, before = ""): Row[] {
  const inside = schema.type === "array" ? (schema.items ?? {}) : schema;
  const at = schema.type === "array" ? `${before}[]` : before;
  return Object.entries(inside.properties ?? {}).flatMap(([field, its]) => {
    const name = at ? `${at}.${field}` : field;
    const shape = its.anyOf?.find((one) => one.type !== "null") ?? its;
    return [{ name, type: typeOf(its), optional: !inside.required?.includes(field), says: its.description }, ...rowsOf(shape, name)];
  });
}
