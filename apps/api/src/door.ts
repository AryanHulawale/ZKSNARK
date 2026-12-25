// The door: a second address for the same server, over HTTPS, that phones and tablets on
// the same network can open. The server itself listens to this computer only.
//
// It is shut until somebody at this computer opens it, and shut again with the server.
// Whoever comes in by it has no more rights than anyone on the internet would: becoming
// the admin takes a setup code, and the door itself can't be worked from outside.

import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { keptCertificate } from "./certificate.ts";
import type { DoorJson } from "../../../packages/core/src/wire.ts";

export type DoorOptions = {
  app: (tls: { key: string; cert: string }) => FastifyInstance; // the server's pages and API, for those who come in
  file: string; // where its certificate is kept
  port: number;
  host?: string; // the addresses it listens on; all of them, unless this says otherwise
  addresses?: () => string[]; // where this computer can be reached
  here?: (ip: string) => boolean; // whether a request came from this computer
};

const TRIES = 10; // ports, from the first one on

export class Door {
  readonly #options: Required<DoorOptions>;
  #open: { app: FastifyInstance; reachable: string[]; addresses: string[]; fingerprint: string; visitors: Set<string> } | null = null;
  #work: Promise<unknown> = Promise.resolve(); // one opening or closing at a time

  constructor(options: DoorOptions) {
    this.#options = { host: "0.0.0.0", addresses: networkAddresses, here: isOwnAddress, ...options };
  }

  state(): DoorJson {
    if (!this.#open) return { open: null };
    const { addresses, fingerprint, visitors } = this.#open;
    return { open: { addresses, fingerprint, visitors: visitors.size } };
  }

  // False if this computer isn't on any network.
  open(): Promise<boolean> {
    return this.#next(async () => this.#open !== null || this.#unlock(this.#options.addresses()));
  }

  close(): Promise<void> {
    return this.#next(() => this.#lock());
  }

  // If it is open and this computer has moved to another network, open it there instead.
  follow(): Promise<void> {
    return this.#next(async () => {
      const reachable = this.#options.addresses();
      if (!this.#open || this.#open.reachable.join() === reachable.join()) return;
      await this.#lock();
      await this.#unlock(reachable);
    });
  }

  async #unlock(reachable: string[]): Promise<boolean> {
    const { file, host, here, port } = this.#options;
    if (reachable.length === 0) return false;
    const { key, cert, fingerprint } = keptCertificate(file, reachable, Date.now());
    const visitors = new Set<string>();
    for (let n = 0; ; n += 1) {
      const app = this.#options.app({ key, cert });
      app.addHook("onRequest", async ({ ip }) => void (here(ip) || visitors.add(ip)));
      try {
        await app.listen({ host, port: port && port + n });
        const at = app.server.address() as AddressInfo;
        this.#open = { app, reachable, addresses: reachable.map((ip) => `https://${ip}:${at.port}`), fingerprint, visitors };
        return true;
      } catch (error) {
        await app.close();
        if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || n + 1 >= TRIES) throw error;
      }
    }
  }

  async #lock(): Promise<void> {
    const app = this.#open?.app;
    this.#open = null;
    app?.server.closeAllConnections();
    await app?.close();
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#work.then(work);
    this.#work = done.catch(() => undefined);
    return done;
  }
}

// Networks that exist only inside this computer: no phone is on them.
const MADE_UP = /virtual|vethernet|vmware|vbox|docker|wsl|hyper-v|tailscale|zerotier|tap|tun/i;
// Windows' name for the hotspot this computer runs. Phones may be on it, but are more
// likely on the network that the computer itself is on.
const HOTSPOT = /^Local Area Connection\*/;

export function networkAddresses(networks: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const unlikely = (name: string) => (MADE_UP.test(name) ? 2 : HOTSPOT.test(name) ? 1 : 0);
  const all = Object.entries(networks).flatMap(([name, list = []]) => list.map((a) => ({ ...a, unlikely: unlikely(name) })));
  const usable = all.filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."));
  return usable.sort((a, b) => a.unlikely - b.unlikely).map((a) => a.address);
}

export function isOwnAddress(ip: string): boolean {
  const address = ip.replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1" || networkAddresses().includes(address);
}
