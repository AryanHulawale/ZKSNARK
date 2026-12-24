// Light, dark, or as this device is set. The choice stays in this browser. index.html sets
// it before anything is drawn, so that a page never flashes in the other one.

import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

const listeners = new Set<() => void>();
const root = document.documentElement;

export const theme = (): Theme => (root.dataset.theme === "light" || root.dataset.theme === "dark" ? root.dataset.theme : "system");

export function setTheme(choice: Theme): void {
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    if (choice === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", choice);
  } catch {
    // a browser that keeps nothing: it holds until the page is left
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useTheme = () => useSyncExternalStore(subscribe, theme);

// Whether the page is dark now, for what CSS can't colour by itself: a canvas.
const night = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (theme() === "system" ? night.matches : theme() === "dark");

function subscribeToAll(listener: () => void) {
  const stop = subscribe(listener);
  night.addEventListener("change", listener);
  return () => {
    stop();
    night.removeEventListener("change", listener);
  };
}

export const useDark = () => useSyncExternalStore(subscribeToAll, isDark);
