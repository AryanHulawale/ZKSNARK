// Which part of an app is open. On its own screen the address says so, and the frame around
// it has the links. Inside another screen, as in the demo, the app remembers it itself, and
// shows tabs.

import { useState } from "react";
import { go, usePath } from "../router.tsx";
import type { Part } from "./screens.ts";

export function usePart(parts: readonly Part[], inside = false): [part: string, open: (to: string) => void] {
  const path = usePath();
  const [kept, keep] = useState(parts[0].to);
  if (inside) return [kept, keep];
  return [parts.find((p) => p.to === path)?.to ?? parts[0].to, go];
}
