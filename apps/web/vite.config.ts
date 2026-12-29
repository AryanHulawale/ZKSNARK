// The web app: one React app with a screen for the phone, the verifier, the admin and the
// attack lab. In development this starts the QueryGuard server next to the pages
// (devServer.ts), and passes requests for its API and the circuit files on to it.

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clientFile } from "../../scripts/client.ts";
import { queryGuardServer, serverPort } from "./devServer.ts";
import { squeeze } from "./squeeze.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(async ({ command, isPreview }) => {
  // xfwd passes on where each request came from: only this computer gets in without a code.
  const server = command === "serve" && !isPreview ? { target: `http://127.0.0.1:${await serverPort()}`, xfwd: true } : undefined;
  return {
    root: HERE,
    plugins: [react(), queryGuardServer(), clientFile(), process.env.VITE_HOSTED ? undefined : squeeze()],
    server: { port: 5173, proxy: server && { "/api": server, "/circuit": server } },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      target: "es2022",
      cssTarget: ["chrome123", "firefox120", "safari17.5"], // the first with light-dark(), which the two themes are written in
    },
  };
});
