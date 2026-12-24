// Whether the QueryGuard server can be reached. Every request tells; when none has for a
// few seconds, this asks. Screens that couldn't open try again once `back` goes up.

import { useSyncExternalStore } from "react";

export type ServerState = { up: boolean | null; back: number }; // up: null until the first answer

// Whether this page is open on the computer the server runs on.
export const onThisComputer = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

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

export const useServer = () => useSyncExternalStore(subscribe, () => state);
