// For whoever connects other software to this server: a program that asks, a command that
// runs at fixed times, messages when an answer is in, and every address of the API.

import type { ComponentType } from "react";
import { hosted } from "../shared/space.ts";
import { Note } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { DEVELOPER_PARTS } from "../shell/places.ts";
import { usePart } from "../shell/usePart.ts";
import { FirstSteps } from "./FirstSteps.tsx";
import { useHere, type Here } from "./here.ts";
import { Reference } from "./Reference.tsx";
import { Scheduled } from "./Scheduled.tsx";
import { Webhooks } from "./Webhooks.tsx";
import "./developers.css";

const PAGES: Record<string, ComponentType<{ here: Here }>> = {
  "/developers": FirstSteps,
  "/developers/schedule": Scheduled,
  "/developers/webhooks": Webhooks,
  "/developers/api": Reference,
};

export function DevelopersScreen() {
  const [part] = usePart(DEVELOPER_PARTS);
  useOpenParts({});
  const here = useHere();
  const Page = PAGES[part];
  return (
    <main className="page developers" key={part}>
      <Page here={here} />
    </main>
  );
}

export const OwnServer = () =>
  hosted && (
    <Note tone="wait">
      <strong>This takes a server of your own.</strong> Here every visitor has a private space that nobody's programs can reach, and nothing runs while no page is open.
    </Note>
  );
