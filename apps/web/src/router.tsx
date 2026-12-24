// Which screen the address asks for. The app is one page: a link changes the address without
// loading the page again, so the phone keeps recording while another screen is open.

import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { screenPath } from "./paths.ts";

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("popstate", changed);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("popstate", changed);
  };
}

const here = screenPath(location.pathname);
if (here !== location.pathname) history.replaceState(null, "", here + location.search + location.hash);

// The screen's path, for example "/admin".
export const usePath = () => useSyncExternalStore(subscribe, () => screenPath(location.pathname));

export function go(to: string): void {
  history.pushState(null, "", to);
  window.scrollTo(0, 0);
  changed();
}

// A link to another screen. Opening it in a new tab works as for any other link.
export function Link({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const follow = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(to);
  };
  return <a href={to} onClick={follow} {...rest} />;
}
