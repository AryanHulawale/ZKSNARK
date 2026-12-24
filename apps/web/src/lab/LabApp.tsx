// The attack lab: a program that plays the attacker, and what it found out. Every number comes
// from the files sim/run.py wrote.

import type { ComponentType } from "react";
import { useOpenParts } from "../shell/parts.ts";
import { LAB_PARTS } from "../shell/screens.ts";
import { usePart } from "../shell/usePart.ts";
import { Attacks } from "./Attacks.tsx";
import { EverydayUse } from "./EverydayUse.tsx";
import { Fakes } from "./Fakes.tsx";
import { Overview } from "./Overview.tsx";
import { WhatLimitsDo } from "./WhatLimitsDo.tsx";
import "./lab.css";

const PAGES: Record<string, ComponentType> = {
  "/lab": Overview,
  "/lab/attacks": Attacks,
  "/lab/limits": WhatLimitsDo,
  "/lab/use": EverydayUse,
  "/lab/fakes": Fakes,
};

export function LabApp() {
  const [part] = usePart(LAB_PARTS);
  useOpenParts({});
  const Page = PAGES[part];
  return (
    <main className="page lab" key={part}>
      <Page />
    </main>
  );
}
