// The demo, on or off. There is one at a time, for one industry, and it goes on while other
// screens are open. React reads it through subscribe() and getState().

import { describe } from "../shared/http.ts";
import { setDemoOn } from "../shared/recording.ts";
import type { Round } from "../verifier/sheet.ts";
import type { IndustryId } from "../industries/list.ts";
import { eraseOld, switchOff, switchOn, type CrowdPhone } from "./crowd.ts";
import { leaveRules, openOffice, type DemoOffice } from "./office.ts";

// How far the viewer has got, kept here so that it is still there after a look at another
// screen.
export type Story = {
  chosen: string; // the person picked out
  round: Round | null; // the last time everybody was asked
  headcountId: string | null;
  guesses: Record<string, { queryIds: string[]; stopped: string | null }>; // by name: the questions about small circles around someone, and why no more can be asked
};

export type DemoState =
  | { at: "off"; problem: string | null }
  | { at: "starting"; industry: IndustryId; step: "rules" | "phones" }
  | { at: "on"; office: DemoOffice; phones: CrowdPhone[]; story: Story }
  | { at: "stopping" };

let state: DemoState = { at: "off", problem: null };
const listeners = new Set<() => void>();

function set(next: DemoState): void {
  state = next;
  setDemoOn(next.at === "on");
  listeners.forEach((listener) => listener());
}

export const getState = () => state;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function tell(patch: Partial<Story>): void {
  if (state.at === "on") set({ ...state, story: { ...state.story, ...patch } });
}

// One tab at a time: a second demo would take the first one's place in the rules.
let letGo: (() => void) | undefined;

function onlyDemo(): Promise<boolean> {
  return new Promise((resolve) => {
    void navigator.locks.request("queryguard-demo", { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<void>((done) => (letGo = done)) : undefined;
    });
  });
}

export async function start(industry: IndustryId): Promise<void> {
  await stop();
  if (state.at !== "off") return;
  set({ at: "starting", industry, step: "rules" });
  try {
    if (!(await onlyDemo())) throw new Error("The demo is already on in another tab. Use that one, or stop it there first.");
    const office = await openOffice(industry);
    set({ at: "starting", industry, step: "phones" });
    const phones = await switchOn(office.scene, office.inner);
    set({ at: "on", office, phones, story: { chosen: phones[0].person.name, round: null, headcountId: null, guesses: {} } });
  } catch (error) {
    letGo?.();
    set({ at: "off", problem: describe(error) });
  }
}

export async function stop(): Promise<void> {
  if (state.at !== "on") return;
  const { phones } = state;
  set({ at: "stopping" });
  await switchOff(phones);
  letGo?.();
  set({ at: "off", problem: null });
}

// Take a demo's zones and verifier out of the rules again.
export async function tidyRules(): Promise<void> {
  try {
    await eraseOld();
    await leaveRules();
    set({ at: "off", problem: null });
  } catch (error) {
    set({ at: "off", problem: describe(error) });
  }
}

// In development, new code can't take over from phones that are on: start the page again.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
