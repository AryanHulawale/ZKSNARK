// Every screen of the app, with its parts. A screen's code is loaded when it is first opened.

import { lazy, type ComponentType } from "react";
import { canInvite } from "../shared/server.ts";
import { hosted } from "../shared/space.ts";
import { ADMIN_PARTS, DEVELOPER_PARTS, INDUSTRY_PARTS, LAB_PARTS, PHONE_PARTS, VERIFIER_PARTS, type Part } from "./places.ts";

export type Screen = Part & { what: string; group: "Apps" | "Tools"; View: ComponentType; parts?: readonly Part[]; here?: () => boolean };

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
    what: "Ask one phone or all of them, plan rounds ahead, and see who was there.",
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
    to: "/industries",
    name: "Industries",
    icon: "building",
    group: "Tools",
    what: "See what to ask in your line of work, and set this server up for it.",
    parts: INDUSTRY_PARTS,
    View: view(async () => (await import("../industries/IndustriesScreen.tsx")).IndustriesScreen),
  },
  {
    to: "/demo",
    name: "Live demo",
    icon: "play",
    group: "Tools",
    what: "Pick an industry, and watch its phones make real proofs in this browser.",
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
    to: "/developers",
    name: "Developers",
    icon: "code",
    group: "Tools",
    what: "Ask from your own software, and be told when an answer is in.",
    parts: DEVELOPER_PARTS,
    View: view(async () => (await import("../developers/DevelopersScreen.tsx")).DevelopersScreen),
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
    here: () => hosted || canInvite(),
    View: view(async () => (await import("../connect/ConnectScreen.tsx")).ConnectScreen),
  },
  {
    to: "/account",
    name: "Account",
    icon: "key",
    group: "Tools",
    what: "Sign in with your username and password, or create an account for your organisation.",
    here: () => hosted,
    View: view(async () => (await import("../account/AccountScreen.tsx")).AccountScreen),
  },
];

export const offered = () => SCREENS.filter((s) => s.here?.() ?? true);

// The screen an address belongs to: "/admin/zones" is a part of "/admin".
export const screenAt = (path: string) => SCREENS.find((s) => s.to === `/${path.split("/")[1]}`);
