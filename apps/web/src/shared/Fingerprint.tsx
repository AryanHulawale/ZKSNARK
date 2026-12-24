// A public key as people compare it: ten bytes of its hash, in groups of four.

import { useEffect, useState } from "react";
import { fingerprint } from "#core/device.ts";

export function Fingerprint({ of }: { of: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    let current = true;
    void fingerprint(of).then((f) => current && setText(f));
    return () => void (current = false);
  }, [of]);
  return <span className="fingerprint">{text || "…"}</span>;
}
