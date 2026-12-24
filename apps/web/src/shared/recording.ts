// What the bar at the top of every screen says about this tab: whether this browser's phone
// is recording, and whether the demo is on. The phone and the demo themselves are loaded
// only when their screens are first opened.

import { useSyncExternalStore } from "react";

export function fact<T>(value: T): [set: (now: T) => void, use: () => T] {
  const listeners = new Set<() => void>();
  const set = (now: T) => {
    if (now === value) return;
    value = now;
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return [set, () => useSyncExternalStore(subscribe, () => value)];
}

export const [setRecording, useRecording] = fact<boolean | null>(null); // null: the phone isn't open in this tab
export const [setDemoOn, useDemoOn] = fact(false);
