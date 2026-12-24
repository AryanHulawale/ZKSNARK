// The report's four hypotheses in its own words, and how each fared in the lab.

import type { IconName } from "../shared/icons.ts";
import type { Tone } from "../shared/tone.ts";

export type Claim = "H1" | "H2" | "H3" | "H4";

export const CLAIMS: Record<Claim, { words: string; verdict: string; tone: Tone; icon: IconName }> = {
  H1: {
    words: "Unrestricted circle queries localize a point to under 50 m within a few dozen queries on real traces.",
    verdict: "H1 holds",
    tone: "good",
    icon: "check",
  },
  H2: {
    words: "A signed zone registry (queries limited to a public grid with a fixed minimum radius) caps leakage at grid resolution regardless of query count.",
    verdict: "H2 needs more",
    tone: "wait",
    icon: "alert",
  },
  H3: {
    words:
      "A per-verifier budget on top of the registry bounds leakage for a single verifier but fails under colluding or Sybil verifiers; a rate-limiting nullifier tied to the authorizer narrows that gap.",
    verdict: "H3 holds in part",
    tone: "wait",
    icon: "alert",
  },
  H4: {
    words: "Refusals themselves leak. Uniform responses reduce that leakage but cost utility; we quantify the trade-off.",
    verdict: "H4 holds, but not for QueryGuard",
    tone: "good",
    icon: "check",
  },
};
