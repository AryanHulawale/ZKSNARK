// Serves .vercel/output on this computer by the rules in its config.json, to try what
// scripts/vercel.ts built before it is deployed.

import { readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OUTPUT, type Route } from "./vercel.ts";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", webp: "image/webp",
  json: "application/json", wasm: "application/wasm", woff2: "font/woff2", webmanifest: "application/manifest+json",
};

export async function preview(output: string): Promise<Server> {
  const { routes } = JSON.parse(readFileSync(path.join(output, "config.json"), "utf8")) as { routes: Route[] };
  const func = path.join(output, "functions/api.func");
  const { handler } = JSON.parse(readFileSync(path.join(func, ".vc-config.json"), "utf8")) as { handler: string };
  const { default: api } = await import(pathToFileURL(path.join(func, handler)).href);
  const fileAt = (address: string) => {
    const file = path.join(output, "static", path.normalize(address === "/" ? "/index.html" : address));
    return file.startsWith(path.join(output, "static")) && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
  };
  return createServer((request, response) => {
    const address = decodeURIComponent((request.url ?? "/").split("?")[0]);
    const send = (file: string) => response.writeHead(200, { "content-type": TYPES[path.extname(file).slice(1)] ?? "application/octet-stream" }).end(readFileSync(file));
    for (const route of routes) {
      const file = route.handle === "filesystem" ? fileAt(address) : undefined;
      if (file) return send(file);
      if (!route.src || !new RegExp(route.src).test(address)) continue;
      for (const [name, value] of Object.entries(route.headers ?? {})) response.setHeader(name, value);
      if (route.continue) continue;
      if (route.dest === "/api") return void api(request, response);
      if (route.dest) return send(fileAt(route.dest)!);
      return response.writeHead(route.status ?? 404).end();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3100);
  (await preview(OUTPUT)).listen(port, "127.0.0.1", () => console.log(`As on Vercel: http://localhost:${port}`));
}
