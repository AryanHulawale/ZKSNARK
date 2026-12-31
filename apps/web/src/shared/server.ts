// Whether the QueryGuard server can be reached. Every request tells; when none has for a
// few seconds, this asks. Screens that couldn't open try again once `back` goes up.

import { useEffect, useState, useSyncExternalStore } from "react";
import { hosted, inThisBrowser } from "./space.ts";

export type ServerState = { up: boolean | null; back: number }; // up: null until the first answer

// Whether this page is open on the computer the server runs on.
export const onThisComputer = () => !hosted && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

// Opened by an address on the same network, as a phone does that scanned the code for it.
export const onThisNetwork = () => /^[\d.]+$|^\[|\.local$/.test(location.hostname);

// Whether this page can show another device the way in.
export const canInvite = () => (hosted ? !inThisBrowser() : onThisComputer());

// An organisation on the public website is kept in a database that counts every request, and
// a free one takes only so many a month. So its screens ask less often.
export const pace = (ms: number) => (hosted && !inThisBrowser() ? 3 * ms : ms);

// Does this now and then again every so often, but not while nobody can see the page.
export function again(ms: number, work: () => void): () => void {
  const look = () => {
    if (!document.hidden) work();
  };
  work();
  const timer = setInterval(look, ms);
  document.addEventListener("visibilitychange", look);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", look);
  };
}

const ASK_EVERY_MS = pace(3000);

let state: ServerState = { up: null, back: 0 };
let heardAt = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

export function heard(up: boolean): void {
  heardAt = Date.now();
  if (up === state.up) return;
  state = { up, back: state.back + (up && state.up === false ? 1 : 0) };
  listeners.forEach((listener) => listener());
}

async function ask() {
  if (document.hidden || Date.now() - heardAt < ASK_EVERY_MS - 100) return;
  try {
    const reply = await fetch("/api/health", { cache: "no-store" });
    heard(reply.ok);
  } catch {
    heard(false);
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (inThisBrowser()) state = { up: true, back: 0 };
  else if (!timer) {
    void ask();
    timer = setInterval(() => void ask(), ASK_EVERY_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

// Whether the public website has somewhere to keep data; undefined until it has said so.
export function useKept(): boolean | undefined {
  const [kept, setKept] = useState<boolean>();
  useEffect(() => {
    if (!hosted) return;
    fetch("/api/health", { cache: "no-store" })
      .then((reply) => reply.json())
      .then((health: { kept?: boolean }) => setKept(health.kept))
      .catch(() => undefined);
  }, []);
  return kept;
}

export const useServer = () => useSyncExternalStore(subscribe, () => state);
