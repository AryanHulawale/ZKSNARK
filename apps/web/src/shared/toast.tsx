// A line at the corner of the screen that says what an action did, and goes away by itself.
// Only for what the person just did, and only when the screen doesn't show it anyway.

import { useSyncExternalStore } from "react";
import { Icon } from "./Icon.tsx";

const STAYS_MS = 4000;
const WARNING_STAYS_MS = 7000;

let toasts: { id: number; text: string; failed: boolean }[] = [];
let count = 0;
const listeners = new Set<() => void>();

function set(next: typeof toasts) {
  toasts = next;
  listeners.forEach((listener) => listener());
}

function show(text: string, failed: boolean) {
  const id = (count += 1);
  set([...toasts.slice(-2), { id, text, failed }]);
  setTimeout(() => set(toasts.filter((t) => t.id !== id)), failed ? WARNING_STAYS_MS : STAYS_MS);
}

export const say = (done: string) => show(done, false);
export const warn = (failed: string) => show(failed, true);

export async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    say(`${what} copied`);
  } catch {
    warn("The browser didn't allow copying. Select the text and copy it by hand.");
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function Toasts() {
  const shown = useSyncExternalStore(subscribe, () => toasts);
  return (
    <div className="toasts" role="status">
      {shown.map(({ id, text, failed }) => (
        <p key={id} className={failed ? "toast failed" : "toast"}>
          <Icon name={failed ? "alert" : "check"} />
          {text}
        </p>
      ))}
    </div>
  );
}
