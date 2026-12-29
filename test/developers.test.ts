// What the Developers screen draws from the server's description of its API, and the words
// for what came of a webhook.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildApp } from "../apps/api/src/app.ts";
import { Hooks } from "../apps/api/src/hooks.ts";
import { PROBLEMS } from "../apps/api/src/post.ts";
import { rowsOf, typeOf, type Schema, type Word } from "../apps/web/src/developers/fields.ts";
import { blocksOf } from "../apps/web/src/developers/prose.ts";
import { groupsOf, type Doc } from "../apps/web/src/developers/reference.ts";
import * as samples from "../apps/web/src/developers/samples.ts";
import { piecesOf, type Language } from "../apps/web/src/shared/code.ts";
import { hookResultText } from "../apps/web/src/shared/format.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { T0 } from "./helpers.ts";

let doc: Doc;
before(async () => {
  const store = new SqliteStore(new DatabaseSync(":memory:"));
  const app = buildApp({ server: new Server({ now: () => T0, store }), hooks: new Hooks({ store, now: () => T0 }) });
  after(() => app.close());
  doc = (await app.inject("/api/openapi.json")).json();
});

const words = (type: readonly Word[]) => type.map((w) => w.text).join("");
const json = (content?: Record<string, { schema: Schema }>) => content?.["application/json"]?.schema;

test("a field's type is told in words", () => {
  const cases: [Schema, string][] = [
    [{ type: "string" }, "text"],
    [{ type: "string", minLength: 1, maxLength: 80 }, "text of up to 80 characters"],
    [{ type: "string", format: "binary" }, "a file"],
    [{ type: "integer", minimum: 1, maximum: 12 }, "whole number from 1 to 12"],
    [{ type: "number", minimum: 10, maximum: 1_000_000 }, "number from 10 to 1,000,000"],
    [{ type: "integer", minimum: 0, maximum: 4_000_000_000 }, "whole number"],
    [{ type: "boolean" }, "true or false"],
    [{ enum: ["inside", "outside"] }, '"inside" or "outside"'],
    [{ type: "string", enum: ["a", "b", "c"] }, '"a", "b" or "c"'],
    [{ const: true }, "true"],
    [{ type: "array", items: { type: "string" } }, "list of text"],
    [{ type: "array", minItems: 3, maxItems: 8, items: { type: "object", properties: {} } }, "list of 3 to 8 objects"],
    [{ type: "array", maxItems: 5, items: { $ref: "#/components/schemas/Mark" } }, "list of up to 5 Mark"],
    [{ $ref: "#/components/schemas/Area" }, "Area"],
    [{ anyOf: [{ $ref: "#/components/schemas/Area" }, { type: "null" }] }, "Area or null"],
    [{ type: "object" }, "object"],
  ];
  for (const [schema, told] of cases) assert.equal(words(typeOf(schema)), told);
  assert.deepEqual(typeOf({ anyOf: [{ $ref: "#/components/schemas/Area" }, { type: "null" }] })[0], { text: "Area", object: "Area" }, "what is described by itself can be opened");
});

test("what a question takes, field by field", () => {
  const rows = rowsOf(json(doc.paths["/api/queries"].post!.requestBody!.content)!);
  assert.deepEqual(
    rows.map((r) => r.name),
    ["deviceId", "zone", "zone.lat", "zone.lon", "zone.radiusMetres", "zone.corners", "zone.corners[].lat", "zone.corners[].lon", "side", "parts", "purpose", "tStart", "tEnd", "nonce", "issuedAt", "expiresAt", "signature"],
  );
  assert.deepEqual(rows.filter((r) => r.optional).map((r) => r.name), ["zone.corners"]);
  assert.match(rows[0].says!, /phone's id/);
});

test("everything in the description comes out as rows with a type", () => {
  const schemas = Object.values(doc.paths).flatMap((methods) =>
    Object.values(methods).flatMap(({ requestBody, responses }) => [json(requestBody?.content), ...Object.values(responses).map((r) => json(r.content))]),
  );
  const all = [...schemas.filter((s) => s !== undefined), ...Object.values(doc.components.schemas)];
  assert.ok(all.length > 60);
  let rows = 0;
  for (const schema of all) {
    for (const { name, type } of rowsOf(schema)) {
      rows += 1;
      assert.match(words(type), /^[^?]+$/, name);
      assert.ok(!/undefined|\[object/.test(`${name} ${words(type)}`), `${name}: ${words(type)}`);
      for (const { object } of type) assert.ok(object === undefined || doc.components.schemas[object], object);
    }
  }
  assert.ok(rows > 300, `${rows}`);
});

test("the addresses come in groups, and a few letters find one", () => {
  const all = groupsOf(doc, "");
  assert.deepEqual(all.map((g) => g.name), doc.tags.map((t) => t.name));
  assert.equal(all.flatMap((g) => g.operations).length, Object.values(doc.paths).flatMap((m) => Object.values(m)).length);
  assert.deepEqual(all[1].operations.map((o) => `${o.method} ${o.path}`), ["GET /api/hook", "PUT /api/hook", "DELETE /api/hook", "POST /api/hook/test"]);
  const found = (typed: string) => groupsOf(doc, typed).flatMap((g) => g.operations.map((o) => o.operationId));
  assert.deepEqual(found("askphone"), ["askPhone"]);
  assert.deepEqual(found("  hook   test "), ["testWebhook"]);
  assert.deepEqual(found("post /api/queries"), ["askPhone"]);
  assert.deepEqual(found("nothing like it"), []);
  assert.deepEqual(groupsOf(doc, "hook test").map((g) => g.name), ["Webhook"], "without the groups that are empty");
});

test("the long texts are drawn whole: paragraphs, lists, code", () => {
  assert.deepEqual(blocksOf("One `a b`.\nStill one.\n\n- first - with a dash\n- `second`\n\n```\nx\n\ny\n```\n\nLast."), [
    { is: "text", spans: [{ text: "One " }, { text: "a b", code: true }, { text: ".\nStill one." }] },
    { is: "list", items: [[{ text: "first - with a dash" }], [{ text: "second", code: true }]] },
    { is: "code", text: "x\n\ny" },
    { is: "text", spans: [{ text: "Last." }] },
  ]);
  const texts = Object.values(doc.paths).flatMap((methods) => Object.values(methods).flatMap((o) => o.description ?? []));
  assert.ok(texts.length > 5, `${texts.length}`);
  for (const text of texts) {
    const drawn = JSON.stringify(blocksOf(text).map((b) => (b.is === "code" ? "" : b.is === "list" ? b.items : b.spans)));
    assert.ok(!/`|\*\*|\]\(|^#/m.test(drawn), drawn);
  }
});

test("colours change nothing in a program's text", () => {
  const w = "http://localhost:3000";
  const { settings, steps, windows, cron } = samples.commandSamples(w, { admin: "0123" });
  const cases: [string, Language][] = [
    [samples.askSample(w), "js"], [samples.readSample(w), "js"], [samples.hookSample(w), "js"], [samples.readPython(w), "python"], [samples.hookPython(), "python"],
    [settings, "shell"], [steps.join("\n"), "shell"], [windows, "shell"], [cron, "shell"], ['{"a": "b\\"c", "n": 1}', "json"], ["", "js"],
  ];
  for (const [text, language] of cases) assert.equal(piecesOf(text, language).map((p) => p.text).join(""), text);
  const of = (text: string, language: Language, is: string) => piecesOf(text, language).filter((p) => p.is === is).map((p) => p.text);
  const js = 'const a = "// no"; // yes "no"\nimportant();';
  assert.deepEqual([of(js, "js", "word"), of(js, "js", "string"), of(js, "js", "comment")], [["const"], ['"// no"'], ['// yes "no"']]);
  assert.deepEqual(of("import os  # a comment\nx = 'def'", "python", "comment"), ["# a comment"]);
  assert.deepEqual(of('def f():\n    """what\n    it does"""', "python", "string"), ['"""what\n    it does"""']);
  assert.deepEqual(of("node a.mjs --to #1", "shell", "comment"), [], "only a line that begins with it");
});

test("what came of a webhook is told in words, whatever it was", () => {
  const told = [...PROBLEMS, "200", "204", "301", "404", "410", "500"].map(hookResultText);
  assert.equal(new Set(told).size, told.length);
  for (const text of told) assert.match(text, /^[A-Z].*\.$/s);
  assert.match(hookResultText("204"), /arrived/i);
  for (const status of ["301", "404", "500"]) assert.ok(hookResultText(status).includes(status), "a number to look for in the other system's log");
});
