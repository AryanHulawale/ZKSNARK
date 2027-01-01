// The accounts of the public website, kept in Supabase (keep.ts). A stand-in plays its REST
// interface: one table, asked and changed as PostgREST does it.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keepFromEnvironment } from "../apps/api/src/keep.ts";
import { Spaces } from "../apps/api/src/spaces.ts";
import { passwordFor, sendTo, sessionOf, signInAs } from "./organisations.ts";

type Row = { name: string; version: number; data: string };
const URL_ = "https://project.supabase.example";

function supabase({ table = true, key = "sb_secret_abc" } = {}) {
  const rows = new Map<string, Row>();
  const seen: { method: string; url: string; headers: Headers }[] = [];
  const fetched = (async (address: string, init: RequestInit) => {
    const url = new URL(address);
    const headers = new Headers(init.headers);
    seen.push({ method: init.method ?? "GET", url: address, headers });
    assert.equal(`${url.origin}${url.pathname}`, `${URL_}/rest/v1/queryguard`);
    if (headers.get("apikey") !== key) return Response.json({ message: "Invalid API key" }, { status: 401 });
    if (!table) return Response.json({ code: "PGRST205", message: "Could not find the table 'public.queryguard' in the schema cache" }, { status: 404 });
    const is = (column: string) => url.searchParams.get(column)?.replace(/^eq\./, "");
    const found = [...rows.values()].filter((r) => (!is("name") || r.name === is("name")) && (!is("version") || String(r.version) === is("version")));
    const shown = (list: Row[]) => list.map((r) => Object.fromEntries((url.searchParams.get("select") ?? "name,version,data").split(",").map((c) => [c, r[c as keyof Row]])));
    const sent = init.body ? (JSON.parse(String(init.body)) as Row) : undefined;
    if (init.method === "POST") {
      assert.match(headers.get("prefer") ?? "", /resolution=ignore-duplicates/);
      if (rows.has(sent!.name)) return Response.json([], { status: 200 });
      rows.set(sent!.name, sent!);
      return Response.json(shown([sent!]), { status: 201 });
    }
    if (init.method === "PATCH" || init.method === "DELETE") {
      assert.ok(is("name"), "never the whole table");
      for (const r of found) init.method === "PATCH" ? Object.assign(r, sent) : rows.delete(r.name);
      return init.method === "PATCH" ? Response.json(shown(found)) : new Response(null, { status: 204 });
    }
    return Response.json(shown(found));
  }) as unknown as typeof fetch;
  return { rows, seen, fetched };
}

test("what is kept in Supabase follows on from what was there", async () => {
  const { rows, seen, fetched } = supabase();
  const keep = keepFromEnvironment({ SUPABASE_URL: `${URL_}/`, SUPABASE_SECRET_KEY: "sb_secret_abc" }, fetched)!;
  const [name, other] = ["user:a.b+c@d", "user:other"];
  assert.equal(await keep.version(name), 0);
  assert.equal(await keep.load(name), undefined);
  assert.equal(await keep.save(name, 0, Buffer.from([0, 255, 7])), true);
  assert.equal(await keep.save(name, 0, Buffer.from("late")), false, "another copy was first");
  assert.equal(await keep.save(other, 0, Buffer.from("other")), true);
  assert.equal(await keep.save(name, 1, Buffer.from("next")), true);
  assert.equal(await keep.save(name, 1, Buffer.from("late")), false, "another copy was first");
  assert.equal(await keep.version(name), 2);
  assert.deepEqual(await keep.load(name), { version: 2, data: Uint8Array.from(Buffer.from("next")) });
  await keep.drop(name);
  assert.equal(await keep.load(name), undefined);
  assert.deepEqual([...rows.keys()], [other]);
  // A new kind of key isn't a token, and Supabase turns it away as one.
  assert.ok(seen.every(({ headers }) => headers.get("authorization") === null));
  // Asking for the version doesn't fetch the data, nor does saving bring it back.
  assert.ok(seen.filter(({ method }) => method !== "DELETE").every(({ url }) => /select=version(&|$)/.test(url) || url.includes("select=version%2Cdata") || url.includes("select=version,data")));
});

test("Supabase is found by the names that Vercel or its own pages give", () => {
  const { fetched } = supabase();
  for (const env of [
    { SUPABASE_URL: URL_, SUPABASE_SECRET_KEY: "k" },
    { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: "k" },
    { NEXT_PUBLIC_SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: "k" },
  ]) assert.ok(keepFromEnvironment(env, fetched));
  assert.equal(keepFromEnvironment({ SUPABASE_URL: URL_ }, fetched), undefined);
  assert.equal(keepFromEnvironment({ SUPABASE_URL: URL_, SUPABASE_ANON_KEY: "k", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }, fetched), undefined, "that key is for anybody");
});

test("the older kind of key is sent as a token too", async () => {
  const key = "eyJhbGciOi.eyJyb2xlIjoi.c2ln";
  const { seen, fetched } = supabase({ key });
  await keepFromEnvironment({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: key }, fetched)!.version("user:asha");
  assert.equal(seen[0].headers.get("authorization"), `Bearer ${key}`);
});

test("people sign up and in with everything kept in Supabase, by two copies of the server", async () => {
  const { rows, fetched } = supabase();
  const copy = () => new Spaces({ folder: mkdtempSync(path.join(tmpdir(), "qg-supabase-")), keep: keepFromEnvironment({ SUPABASE_URL: URL_, SUPABASE_SECRET_KEY: "sb_secret_abc" }, fetched) });
  const [one, two] = [copy(), copy()];
  const up = await sendTo(one, {})("/api/account/sign-up", { name: "asha", organisation: "Test College", ...(await passwordFor("asha")) });
  assert.equal(up.status, 201);
  const back = await signInAs(two, "asha");
  assert.equal(back.status, 200);
  const { space } = (back.body as { me: { space: string } }).me;
  assert.equal((await sendTo(two, { space, session: sessionOf(back) })("/api/registry")).status, 200);
  assert.ok(rows.has("user:asha"));
  one.close();
  two.close();
});

test("a database without its table says what to do", async () => {
  const { fetched } = supabase({ table: false });
  const spaces = new Spaces({ folder: mkdtempSync(path.join(tmpdir(), "qg-supabase-")), keep: keepFromEnvironment({ SUPABASE_URL: URL_, SUPABASE_SECRET_KEY: "sb_secret_abc" }, fetched) });
  const { status, body } = await signInAs(spaces, "asha");
  assert.equal(status, 503);
  assert.match(String(body.message), /table.*docs\/supabase\.sql/);
  spaces.close();
});

test("the table is closed to everybody but the server", () => {
  const sql = readFileSync(new URL("../docs/supabase.sql", import.meta.url), "utf8").toLowerCase();
  assert.match(sql, /create table if not exists public\.queryguard/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on (table )?public\.queryguard from anon, authenticated/);
  assert.doesNotMatch(sql, /create policy|drop table/);
});
