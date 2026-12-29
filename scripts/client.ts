// The client for programs (packages/client) as one file without packages, which the server
// hands out as /queryguard-client.mjs, with its keys put in (apps/api/src/clientKeys.ts). The
// website's build makes it (clientFile below, in apps/web/vite.config.ts), and the
// development server when somebody asks for it.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { CLIENT, clientWithKeys, NO_KEYS } from "../apps/api/src/clientKeys.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = path.join(ROOT, "packages/client/src/keys.ts");
export { CLIENT };
const TYPES = "queryguard-client.d.mts"; // for programs written in TypeScript

const BANNER = `// QueryGuard for programs: a library to import, and a command to run. Node 20 or later.
//
//   node ${CLIENT} help
//
// It is one file, made from packages/client of the server it came from. The keys that proofs
// are checked with are in it, so it has to be the same version as the server.`;

// Its text, still without the keys.
export async function clientText(): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "warn",
    ssr: { noExternal: true, target: "node" },
    plugins: [{ name: "keys-in-file", enforce: "pre", load: (id) => (path.resolve(id) === KEYS ? `const keys = ${NO_KEYS};\nexport const keyOf = (circuit) => keys[circuit];\n` : undefined) }],
    build: {
      ssr: "packages/client/src/index.ts",
      write: false,
      target: "node20",
      minify: false,
      rolldownOptions: { output: { entryFileNames: CLIENT, codeSplitting: false, banner: BANNER } },
    },
  });
  const { output } = (Array.isArray(result) ? result[0] : result) as { output: { type: string; code?: string }[] };
  if (output.length !== 1 || !output[0].code) throw new Error("The client came out as more than one file.");
  return output[0].code;
}

const typesText = () => readFile(path.join(ROOT, "packages/client", TYPES), "utf8");

// Puts both next to the website's pages.
export function clientFile(): Plugin {
  const files = { [CLIENT]: clientText, [TYPES]: typesText };
  return {
    name: "client-file",
    async generateBundle() {
      for (const [fileName, text] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source: await text() });
    },
    configureServer({ middlewares }) {
      for (const [name, text] of Object.entries(files)) {
        middlewares.use(`/${name}`, (_, response, next) => {
          text().then((source) => response.setHeader("content-type", "text/javascript; charset=utf-8").end(name === CLIENT ? clientWithKeys(source) : source), next);
        });
      }
    },
  };
}
