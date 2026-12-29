// Settings, from the environment. They are checked before the server starts, all at once:
// a wrong one, or one whose name is misspelt, is a problem to put right, not something to
// find out about later. docs/operations.md has the list for people who run a server.

import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Tiles } from "./pagePolicy.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// The built web app (npm run build:web), served at / when it exists.
export const WEB_ROOT = path.join(ROOT, "apps", "web", "dist");

export type Backups = { folder: string; everyHours: number; keep: number };
export const backupFolder = ({ backups, database }: Settings): string => backups?.folder ?? path.join(path.dirname(database), "backups");
export type Settings = {
  database: string; // the SQLite file
  host: string; // this computer only, unless it says otherwise (0.0.0.0 for everywhere)
  port: number;
  doorHost: string; // the door for phones on the same network (door.ts)
  doorPort: number;
  localAdmin: boolean; // a page opened on this computer can become the admin without a code (local.ts)
  logLevel: string;
  trustProxy: false | string[]; // the web servers in front, which may say where a request came from
  limits: boolean; // how often one sender may ask (limits.ts)
  metricsToken?: string; // opens /api/metrics
  tiles?: Tiles | null; // the pictures under the maps; null for none, OpenStreetMap's unless it says otherwise
  backups?: Backups;
  hookHosts: string[]; // on this server's own network, where webhooks may go too (post.ts)
  stopWithParent: boolean; // set by the pages' development server, which starts this one
};

export class SettingsProblem extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

const LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"];
const NAMES = [
  "QG_DB",
  "QG_LOG",
  "QG_TRUST_PROXY",
  "QG_LIMITS",
  "QG_METRICS_TOKEN",
  "QG_BACKUPS",
  "QG_BACKUP_HOURS",
  "QG_BACKUPS_KEPT",
  "QG_TILES",
  "QG_TILES_CREDIT",
  "QG_HOOK_HOSTS",
  "QG_STOP_WITH_PARENT",
];

export function settingsFrom(env: NodeJS.ProcessEnv | Record<string, string>): Settings {
  const problems: string[] = [];
  // An empty value is how some programs write "not set".
  const read = (name: string) => (env[name]?.trim() ? env[name].trim() : undefined);
  const whole = (name: string, otherwise: number, least: number, most: number): number => {
    const text = read(name);
    if (text === undefined) return otherwise;
    const n = Number(text);
    if (/^\d+$/.test(text) && n >= least && n <= most) return n;
    problems.push(`${name} must be a whole number from ${least} to ${most}, not "${text}".`);
    return otherwise;
  };

  for (const name of Object.keys(env)) {
    if (name.startsWith("QG_") && !NAMES.includes(name)) problems.push(`${name} isn't a setting. The ones there are: ${NAMES.slice(0, -1).join(", ")}.`);
  }
  // Behind a web server that passes requests on, every request looks as if it came from this
  // computer. So in production there's no way in without a code.
  const production = read("NODE_ENV") === "production";
  const logLevel = read("QG_LOG") ?? (production ? "info" : "error");
  if (!LEVELS.includes(logLevel)) problems.push(`QG_LOG must be one of ${LEVELS.join(", ")}, not "${logLevel}".`);
  const limits = read("QG_LIMITS") ?? "on";
  if (!["on", "off"].includes(limits)) problems.push(`QG_LIMITS must be on or off, not "${limits}".`);
  const metricsToken = read("QG_METRICS_TOKEN");
  if (metricsToken !== undefined && (metricsToken.length < 24 || /\s/.test(metricsToken))) problems.push("QG_METRICS_TOKEN must have 24 characters or more, without spaces.");
  const folder = read("QG_BACKUPS");
  const [everyHours, keep] = [whole("QG_BACKUP_HOURS", 24, 1, 168), whole("QG_BACKUPS_KEPT", 14, 1, 1000)];

  const settings: Settings = {
    database: read("QG_DB") ?? path.join(ROOT, "data", "queryguard.db"),
    host: read("HOST") ?? "127.0.0.1",
    port: whole("PORT", 3000, 0, 65_535),
    doorHost: read("DOOR_HOST") ?? "0.0.0.0",
    doorPort: whole("DOOR_PORT", 3443, 0, 65_535),
    localAdmin: !production,
    logLevel,
    trustProxy: proxies(read("QG_TRUST_PROXY"), problems),
    limits: limits === "on",
    metricsToken,
    tiles: tilesFrom(read("QG_TILES"), read("QG_TILES_CREDIT"), problems),
    backups: folder === undefined ? undefined : { folder, everyHours, keep },
    hookHosts: hosts(read("QG_HOOK_HOSTS"), problems),
    stopWithParent: read("QG_STOP_WITH_PARENT") === "1",
  };
  if (problems.length > 0) throw new SettingsProblem(problems);
  return settings;
}

// A host that may begin with {s}, which stands for one of several servers.
const TILES = /^https:\/\/(\{s\}\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?\/[^\s;,'"]*$/i;

function tilesFrom(url: string | undefined, credit: string | undefined, problems: string[]): Settings["tiles"] {
  if (url === undefined) return undefined;
  if (url === "none") return null;
  if (!TILES.test(url) || !["{z}", "{x}", "{y}"].every((part) => url.includes(part))) {
    problems.push(`QG_TILES must be none, or an https address with {z}, {x} and {y} in it, not "${url}".`);
  } else if (credit === undefined) {
    problems.push("QG_TILES_CREDIT must say whose maps QG_TILES shows, as whoever makes them asks.");
  }
  return { url, credit: credit ?? "" };
}

const NETWORK = /^(\d{1,3}(\.\d{1,3}){3}|[\da-fA-F]*:[\da-fA-F:]*)(\/\d{1,3})?$|^(loopback|linklocal|uniquelocal)$/;

function proxies(text: string | undefined, problems: string[]): Settings["trustProxy"] {
  if (text === undefined) return false;
  const networks = text.split(",").map((n) => n.trim());
  if (networks.every((n) => NETWORK.test(n) && !n.endsWith("/0"))) return networks;
  problems.push(`QG_TRUST_PROXY must be the addresses of the web servers in front, such as 10.0.0.5 or 10.0.0.0/8, or loopback or uniquelocal, not "${text}".`);
  return false;
}

const HOST = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;

function hosts(text: string | undefined, problems: string[]): string[] {
  if (text === undefined) return [];
  const names = text.toLowerCase().split(",").map((n) => n.trim());
  if (names.every((n) => HOST.test(n) || isIP(n))) return names;
  problems.push(`QG_HOOK_HOSTS must be names or addresses of computers, such as hr.internal or 10.0.0.5, separated by commas, not "${text}".`);
  return [];
}

// The same for a program that can't go on without them.
export function settingsOrExit(): Settings {
  try {
    return settingsFrom(process.env);
  } catch (error) {
    if (!(error instanceof SettingsProblem)) throw error;
    console.error(`\nThese settings need putting right:\n${error.problems.map((p) => `  - ${p}`).join("\n")}\n`);
    process.exit(1);
  }
}
