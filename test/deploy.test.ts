// What it takes to run a server on another computer than the one it was written on: the
// packages package.json says it needs, and the files the container image copies.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../apps/api/src/config.ts";
import { toBuild } from "../scripts/build.ts";
import { CIRCUITS } from "../packages/core/src/circuit.ts";

const text = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const { dependencies } = JSON.parse(text("package.json")) as { dependencies: Record<string, string> };

// What is started on a server: the server, and the commands for whoever looks after it.
const STARTED = ["apps/api/src/main.ts", ...["build", "admin", "backup", "check", "verifier"].map((name) => `scripts/${name}.ts`)];

// The files these load, and the packages, without what is only there for its types.
function loaded(from: string[]): { files: Set<string>; packages: Set<string> } {
  const [files, packages] = [new Set<string>(), new Set<string>()];
  const add = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const code = text(file);
    const names = [
      ...[...code.matchAll(/^(?:import|export) (?!type\b)[^"';]*?from "([^"]+)"/gm), ...code.matchAll(/^import "([^"]+)"/gm), ...code.matchAll(/\bimport\("([^"]+)"\)/g)].map((m) => m[1]),
      ...[...code.matchAll(/new URL\("(\.[^"]+\.ts)", import\.meta\.url\)/g)].map((m) => m[1]),
    ];
    for (const name of names) {
      if (name.startsWith(".")) add(path.posix.join(path.posix.dirname(file), name));
      else if (name.startsWith("#core/")) add(name.replace("#core/", "packages/core/src/"));
      else if (!name.startsWith("node:")) packages.add(name.match(/^(@[^/]+\/)?[^/]+/)![0]);
    }
    for (const [, name] of code.matchAll(/node_modules\/([a-z0-9]+)\//g)) packages.add(name); // started or read, not imported
  };
  from.forEach(add);
  return { files, packages };
}

test("a server runs, and makes its keys, with only the packages it says it needs", () => {
  const { packages } = loaded(STARTED);
  assert.ok(packages.has("fastify") && packages.has("snarkjs") && packages.has("circom2"));
  assert.deepEqual([...packages].filter((name) => !dependencies[name]), []);
});

// ---------------- the container image ----------------

const instructions = (name: string) => text(name).replace(/\\\n\s*/g, " ").split("\n").filter((line) => line && !line.startsWith("#"));

test("the image has every file that the server loads", () => {
  const lines = instructions("Dockerfile");
  const last = lines.slice(lines.findLastIndex((line) => line.startsWith("FROM ")));
  const copied = last.filter((line) => /^COPY (?!--from)/.test(line)).flatMap((line) => line.replace(/^COPY (--\S+ )*/, "").split(" ").slice(0, -1));
  const { files } = loaded(STARTED);
  assert.deepEqual([...files].filter((file) => !copied.some((from) => file === from || file.startsWith(`${from}/`))), []);
  for (const from of copied) assert.ok(existsSync(path.join(ROOT, from)), from);
  for (const needed of ["circuits", "package.json", "packages/client/queryguard-client.d.mts"]) assert.ok(copied.some((from) => needed === from || needed.startsWith(`${from}/`)), needed);
  assert.ok(last.some((line) => /^COPY --from=\w+ \S*apps\/web\/dist /.test(line)), "and the pages");
});

test("no data, keys or secrets go into the image", () => {
  const ignored = instructions(".dockerignore");
  for (const name of ["data", "circuits/build", "node_modules", ".git", "**/.env*"]) assert.ok(ignored.includes(name), name);
});

test("in the image it runs as nobody in particular, keeps its data outside, and says how it is", () => {
  const all = instructions("Dockerfile").join("\n");
  assert.match(all, /^USER node$/m);
  assert.match(all, /^VOLUME .*\/data/m);
  assert.match(all, /^HEALTHCHECK .*\/api\/ready/m);
  assert.match(all, /NODE_ENV=production/);
});

// ---------------- the keys ----------------

test("building again leaves the keys that are there, unless somebody asks for new ones", () => {
  assert.deepEqual(toBuild([], []), []);
  assert.deepEqual(toBuild([], ["headcount"]), ["headcount"]);
  assert.deepEqual(toBuild(["--again"], []), CIRCUITS);
});
