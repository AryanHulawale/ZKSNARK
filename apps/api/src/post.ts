// Sends one webhook, and says what came of it: the status of the answer ("200"), or what
// went wrong.
//
// A verifier chooses the address, so it could name one that only this server can reach: its
// own computer, or another on the same network. So it must be a public one, or a computer
// that the settings name (QG_HOOK_HOSTS). The name is looked up here and the connection goes
// to the very address that was checked; looking it up twice could give two answers. Nobody
// is followed to another address (3xx), and what the other side says isn't kept.

import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

type Found = { address: string; family: number };
export type Options = {
  ownHosts?: readonly string[];
  timeout?: number; // ms, for all of it
  resolve?: (host: string) => Promise<Found[]>;
};

export const PROBLEMS = ["private-address", "unknown-host", "certificate", "timeout", "unreachable"] as const;
type Problem = (typeof PROBLEMS)[number];

const TIMEOUT_MS = 15_000;

// https://www.iana.org/assignments/iana-ipv4-special-registry and its sister for IPv6
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv6");
const PUBLIC_6 = new BlockList();
PUBLIC_6.addSubnet("2000::", 3, "ipv6");

export function isPublic(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !NOT_PUBLIC.check(address, "ipv4");
  return family === 6 && PUBLIC_6.check(address, "ipv6") && !NOT_PUBLIC.check(address, "ipv6");
}

const PRIVATE = Object.assign(new Error("not a public address"), { code: "PRIVATE" });

// The name of the computer in an address, without the brackets around an IPv6 one.
export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "").toLowerCase();

export async function post(address: string, headers: Record<string, string>, body: string, { ownHosts = [], timeout = TIMEOUT_MS, resolve = lookUp }: Options = {}): Promise<string> {
  const url = new URL(address);
  const host = hostOf(url);
  const anywhere = ownHosts.includes(host);
  if (!anywhere && isIP(host) && !isPublic(host)) return "private-address";

  // Not used for an address in numbers.
  const checked: LookupFunction = (name, options, done) => {
    resolve(name).then(
      (found) => {
        if (!anywhere && !found.every((f) => isPublic(f.address))) return done(PRIVATE, "", 0);
        if (options.all) return done(null, found);
        done(null, found[0].address, found[0].family);
      },
      (error) => done(error, "", 0),
    );
  };

  const request = url.protocol === "https:" ? https.request : http.request;
  return new Promise((settle) => {
    const signal = AbortSignal.timeout(timeout);
    const sending = request(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "QueryGuard-Webhooks/1", "content-length": Buffer.byteLength(body), ...headers },
      lookup: checked,
      agent: false, // a connection of its own, closed afterwards
      signal,
    });
    sending.on("response", (response) => {
      settle(`${response.statusCode}`);
      response.destroy();
    });
    sending.on("error", (error: NodeJS.ErrnoException) => settle(signal.aborted ? "timeout" : problemIn(error)));
    sending.on("close", () => settle("unreachable")); // neither of the two: it wanted to go on in another protocol
    sending.end(body);
  });
}

function problemIn({ code = "", message }: NodeJS.ErrnoException): Problem {
  if (code === "PRIVATE") return "private-address";
  if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(code)) return "unknown-host";
  if (/CERT|SELF_SIGNED|UNABLE_TO/.test(code) || /certificate/i.test(message)) return "certificate";
  return "unreachable";
}

async function lookUp(host: string): Promise<Found[]> {
  return lookup(host, { all: true });
}
