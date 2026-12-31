// Checks every proof in this browser as soon as it arrives, denied ones too: the check
// covers the gate's decision as well as the proof.

import { useEffect, useState } from "react";
import type { DeviceKeys } from "#core/device.ts";
import type { ResultJson } from "#core/wire.ts";
import { checkOnce, type Check } from "./check.ts";

export function useChecks(token: string, results: ResultJson[], keys: DeviceKeys | null): Record<string, Check> {
  const [checks, setChecks] = useState<Record<string, Check>>({});
  useEffect(() => {
    for (const result of results) {
      if (!result.proofs || checks[result.queryId]) continue;
      setChecks((c) => ({ ...c, [result.queryId]: { state: "checking" } }));
      void checkOnce(token, result, keys).then((check) => setChecks((c) => ({ ...c, [result.queryId]: check })));
    }
  }, [token, results, checks, keys]);
  return checks;
}
