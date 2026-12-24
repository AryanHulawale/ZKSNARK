// In development one command runs everything (npm run dev): Vite serves the pages, and this
// starts the QueryGuard server next to it, restarts it when its code changes, and stops it
// when Vite stops. If a QueryGuard server is already running on the port, that one is used.

import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SERVER_CODE = [path.join(ROOT, "apps", "api", "src"), path.join(ROOT, "packages", "core", "src")];
const WANTED = Number(process.env.PORT ?? 3000);

type Running = { port: number; child?: ChildProcess; restarting?: Promise<void> };
// Vite loads this file again whenever its settings change. The server carries on.
const kept = globalThis as { queryGuardServer?: Running };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function answers(port: number): Promise<boolean> {
  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return ((await health.json()) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
}

function freePort(port: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    const probe = net.createServer().once("error", () => resolve(undefined));
    probe.listen(port, "127.0.0.1", () => {
      const { port: got } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(got));
    });
  });
}

// The port the pages find the server on.
export async function serverPort(): Promise<number> {
  if (!kept.queryGuardServer) {
    const running = await answers(WANTED);
    kept.queryGuardServer = { port: running ? WANTED : ((await freePort(WANTED)) ?? (await freePort(0)) ?? WANTED) };
    if (!running) await start(kept.queryGuardServer);
  }
  return kept.queryGuardServer.port;
}

// Returns once the server answers, or has given up and said why.
async function start(server: Running): Promise<void> {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "apps/api/src/main.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(server.port), QG_STOP_WITH_PARENT: "1" },
    stdio: ["pipe", "inherit", "inherit"],
  });
  server.child = child;
  for (let tries = 0; tries < 100 && child.exitCode === null; tries += 1) {
    if (await answers(server.port)) return;
    await wait(150);
  }
}

async function restart(server: Running): Promise<void> {
  const { child } = server;
  if (child && child.exitCode === null) {
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.stdin?.end();
    await Promise.race([gone, wait(3000)]);
    if (child.exitCode === null) child.kill();
  }
  await start(server);
}

export function queryGuardServer(): Plugin {
  return {
    name: "queryguard-server",
    apply: "serve",
    configureServer(vite) {
      const server = kept.queryGuardServer;
      if (!server?.child) return; // somebody else's server: not this one's to restart
      vite.watcher.add(SERVER_CODE);
      let soon: ReturnType<typeof setTimeout> | undefined;
      vite.watcher.on("change", (file) => {
        if (!SERVER_CODE.some((folder) => path.resolve(file).startsWith(folder + path.sep))) return;
        clearTimeout(soon);
        soon = setTimeout(() => {
          server.restarting = (server.restarting ?? Promise.resolve()).then(() => restart(server));
          void server.restarting.then(() => vite.config.logger.info("QueryGuard server restarted", { timestamp: true }));
        }, 300);
      });
    },
  };
}
