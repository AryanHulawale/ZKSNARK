// Every screen of the app, with its parts. A screen's code is loaded when it is first opened.

import { lazy, type ComponentType } from "react";
import type { IconName } from "../shared/icons.ts";
import { onThisComputer } from "../shared/server.ts";

export type Part = { to: string; name: string; short?: string; icon: IconName }; // `short` for the bar at the foot of a phone's screen
export type Screen = Part & { what: string; group: "Apps" | "Tools"; View: ComponentType; parts?: readonly Part[]; here?: () => boolean };

export const PHONE_PARTS: readonly Part[] = [
  { to: "/phone", name: "Questions", icon: "ask" },
  { to: "/phone/privacy", name: "Privacy", icon: "hidden" },
  { to: "/phone/records", name: "Records", icon: "log" },
];

export const VERIFIER_PARTS: readonly Part[] = [
  { to: "/verifier", name: "Ask a phone", icon: "ask" },
  { to: "/verifier/attendance", name: "Attendance", icon: "verified" },
  { to: "/verifier/headcount", name: "Headcount", icon: "count" },
  { to: "/verifier/history", name: "History", icon: "log" },
];

export const ADMIN_PARTS: readonly Part[] = [
  { to: "/admin", name: "Overview", icon: "home" },
  { to: "/admin/zones", name: "Zones", icon: "map" },
  { to: "/admin/verifiers", name: "Verifiers", icon: "people" },
  { to: "/admin/limits", name: "Limits", icon: "limits" },
  { to: "/admin/log", name: "Audit log", icon: "log" },
];

export const LAB_PARTS: readonly Part[] = [
  { to: "/lab", name: "Overview", icon: "home" },
  { to: "/lab/attacks", name: "Finding a phone", short: "Attacks", icon: "target" },
  { to: "/lab/limits", name: "What limits do", short: "Limits", icon: "limits" },
  { to: "/lab/use", name: "Everyday use", short: "Use", icon: "people" },
  { to: "/lab/fakes", name: "Fake locations", short: "Fakes", icon: "pin" },
];

export class NotLoaded extends Error {}

const loads: (() => Promise<unknown>)[] = [];

function view(load: () => Promise<ComponentType>) {
  loads.push(load);
  return lazy(async () => {
    try {
      return { default: await load() };
    } catch (cause) {
      throw new NotLoaded("A screen's code didn't load.", { cause });
    }
  });
}

// The code of the screens that weren't opened yet, for a moment when there's nothing else to
// do. They then open at once, also while the server is away.
export async function fetchScreens(): Promise<void> {
  for (const load of loads) await load().catch(() => {});
}

export const SCREENS: readonly Screen[] = [
  {
    to: "/phone",
    name: "Phone",
    icon: "phone",
    group: "Apps",
    what: "Keep your location on this device, choose who may ask, and answer with proofs.",
    parts: PHONE_PARTS,
    View: view(async () => (await import("../phone/PhoneScreen.tsx")).PhoneScreen),
  },
  {
    to: "/verifier",
    name: "Verifier",
    icon: "verified",
    group: "Apps",
    what: "Ask one phone, take attendance with all of them, or count heads without names.",
    parts: VERIFIER_PARTS,
    View: view(async () => (await import("../verifier/VerifierApp.tsx")).VerifierApp),
  },
  {
    to: "/admin",
    name: "Admin",
    icon: "limits",
    group: "Apps",
    what: "Decide which zones can be asked about, who may ask, and how often.",
    parts: ADMIN_PARTS,
    View: view(async () => (await import("../admin/AdminApp.tsx")).AdminApp),
  },
  {
    to: "/demo",
    name: "Live demo",
    icon: "play",
    group: "Tools",
    what: "A college, a hall and ten phones that make real proofs in this browser.",
    View: view(async () => (await import("../demo/DemoScreen.tsx")).DemoScreen),
  },
  {
    to: "/site",
    name: "Site screen",
    icon: "screen",
    group: "Tools",
    what: "Show a changing code at a door, so that a phone can prove it was really there.",
    View: view(async () => (await import("../site/SiteScreen.tsx")).SiteScreen),
  },
  {
    to: "/check",
    name: "Check a receipt",
    icon: "receipt",
    group: "Tools",
    what: "Open an answer that somebody saved, and check it again on any computer.",
    View: view(async () => (await import("../check/CheckScreen.tsx")).CheckScreen),
  },
  {
    to: "/lab",
    name: "Attack lab",
    icon: "flask",
    group: "Tools",
    what: "Watch an attacker look for a phone by asking, and see what stops them and what doesn't.",
    parts: LAB_PARTS,
    View: view(async () => (await import("../lab/LabApp.tsx")).LabApp),
  },
  {
    to: "/connect",
    name: "Use a real phone",
    icon: "qr",
    group: "Tools",
    what: "Open this app on a phone nearby by scanning a code.",
    here: onThisComputer,
    View: view(async () => (await import("../connect/ConnectScreen.tsx")).ConnectScreen),
  },
];

export const offered = () => SCREENS.filter((s) => s.here?.() ?? true);

// The screen an address belongs to: "/admin/zones" is a part of "/admin".
export const screenAt = (path: string) => SCREENS.find((s) => s.to === `/${path.split("/")[1]}`);
