// Builds the website the way Vercel wants it (`npm run build:vercel`, which vercel.json
// names): a folder .vercel/output with the pages and circuits as files, the API as one
// function, and the addresses of both. https://vercel.com/docs/build-output-api
//
// `npm run preview:vercel` serves that folder on this computer, by the same rules.

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { CIRCUITS } from "../packages/core/src/circuit.ts";
import { artifacts, BUILD_DIR } from "../packages/core/src/zk.ts";
import { CLIENT, clientWithKeys } from "../apps/api/src/clientKeys.ts";
import { pagePolicy, SAFE_HEADERS } from "../apps/api/src/pagePolicy.ts";
import { ensureArtifacts } from "./build.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUTPUT = path.join(ROOT, ".vercel/output");
// Vercel keeps node_modules from one build to the next. The proving keys are random, so
// keeping them saves a minute, and answers saved from the last version can still be checked.
const KEPT = path.join(ROOT, "node_modules/.cache/queryguard-circuits");

export type Route = { src?: string; dest?: string; headers?: Record<string, string>; continue?: boolean; status?: number; handle?: string };

// The same rules as in app.ts: any address that isn't the API's or a file's is a screen.
export function routes(page: string): Route[] {
  return [
    { src: "^/.*$", headers: SAFE_HEADERS, continue: true },
    { src: "^/(?!(?:api|circuit|assets)/).*$", headers: { "content-security-policy": pagePolicy(page) }, continue: true },
    { src: "^/assets/.*$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
    { handle: "filesystem" },
    { src: "^/api/.*$", dest: "/api" },
    { src: "^/(?!(?:api|circuit|assets)(?:/|$))(?!.*\\.(?!html$)[^/]*$).*$", dest: "/index.html" },
    { src: "^/.*$", status: 404 },
  ];
}

// The server in one file. It lies where its source does, so that zk.ts finds the circuits.
export async function buildFunction(folder: string): Promise<void> {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "warn",
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: "apps/api/src/vercel.ts",
      outDir: path.join(folder, "apps/api/src"),
      emptyOutDir: true,
      target: "node24",
      minify: false,
      rolldownOptions: { output: { entryFileNames: "vercel.mjs", codeSplitting: false } },
    },
  });
  await mkdir(path.join(folder, "circuits/build"), { recursive: true });
  for (const name of CIRCUITS) await cp(artifacts(name).vkey, path.join(folder, "circuits/build", path.basename(artifacts(name).vkey)));
  const major = Number(process.versions.node.split(".")[0]);
  const config = {
    runtime: `nodejs${major % 2 ? major - 1 : major}.x`, // Vercel has the even ones
    handler: "apps/api/src/vercel.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    memory: 1024,
    maxDuration: 30,
    regions: ["bom1"], // Mumbai: near the people who use it, and near the database
  };
  await writeFile(path.join(folder, ".vc-config.json"), JSON.stringify(config, null, 2));
  await writeFile(path.join(folder, "package.json"), JSON.stringify({ type: "module" }));
}

async function circuits(): Promise<void> {
  await cp(KEPT, BUILD_DIR, { recursive: true, force: false }).catch(() => undefined); // none kept yet
  await ensureArtifacts();
  await cp(BUILD_DIR, KEPT, { recursive: true, filter: (file) => !file.endsWith(".ptau") });
}

async function buildSite(): Promise<void> {
  await (process.env.VERCEL ? circuits() : ensureArtifacts());
  await rm(OUTPUT, { recursive: true, force: true });
  const site = path.join(OUTPUT, "static");
  process.env.VITE_HOSTED = "1"; // for apps/web/src/shared/space.ts
  await build({ configFile: path.join(ROOT, "apps/web/vite.config.ts"), build: { outDir: site } });
  const client = path.join(site, CLIENT);
  await writeFile(client, clientWithKeys(await readFile(client, "utf8")));
  await mkdir(path.join(site, "circuit"), { recursive: true });
  for (const name of CIRCUITS) {
    const { wasm, zkey, vkey } = artifacts(name);
    for (const file of [wasm, zkey, vkey]) await cp(file, path.join(site, "circuit", path.basename(file)));
  }
  await buildFunction(path.join(OUTPUT, "functions/api.func"));
  const page = await readFile(path.join(site, "index.html"), "utf8");
  await writeFile(path.join(OUTPUT, "config.json"), JSON.stringify({ version: 3, routes: routes(page) }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSite();
  console.log("ready for Vercel:", OUTPUT);
  process.exit(0); // the proving library's threads would keep it waiting
}
