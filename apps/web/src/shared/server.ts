// Whether the QueryGuard server can be reached. Every request tells; when none has for a
// few seconds, this asks. Screens that couldn't open try again once `back` goes up.

import { useEffect, useState, useSyncExternalStore } from "react";
import { hosted } from "./space.ts";

export type ServerState = { up: boolean | null; back: number }; // up: null until the first answer

// Whether this page is open on the computer the server runs on.
export const onThisComputer = () => !hosted && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

// Opened by an address on the same network, as a phone does that scanned the code for it.
export const onThisNetwork = () => /^[\d.]+$|^\[|\.local$/.test(location.hostname);

// Whether this page can show another device the way in.
export const canInvite = () => hosted || onThisComputer();

const ASK_EVERY_MS = 3000;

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
  if (!timer) {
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
