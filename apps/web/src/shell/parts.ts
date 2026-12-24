// The parts of the open app as its frame shows them: which ones have something waiting, and
// how much. An app says so once it is open; until then its parts aren't offered.

import { useEffect } from "react";
import { fact } from "../shared/recording.ts";

export type Waiting = Record<string, number>; // by the part's address

const [setParts, useParts] = fact<Waiting | null>(null);
export { useParts };

// `null` for an app shown inside another screen.
export function useOpenParts(waiting: Waiting | null): void {
  const text = JSON.stringify(waiting);
  useEffect(() => setParts(JSON.parse(text) as Waiting | null), [text]);
  useEffect(() => () => setParts(null), []);
}
