// The door that lets phones and tablets on the same network in (apps/api/src/door.ts). Only
// a page opened on the server's own computer can see it, or work it.

import { useCallback, useEffect, useState } from "react";
import type { DoorJson } from "#core/wire.ts";
import { api, describe, httpProblem } from "./http.ts";
import { onThisComputer } from "./server.ts";

const LOOK_EVERY_MS = 3000;

const NO_NETWORK = "This computer isn't on a network. Connect it to the Wi-Fi the phone is on, or to the phone's hotspot, then try again.";

// `state` is undefined until the server has answered, and null if this page can't work a door.
export function useDoor() {
  const [state, setState] = useState<DoorJson | null | undefined>(onThisComputer() ? undefined : null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!onThisComputer()) return;
    let current = true;
    const look = async () => {
      const reply = await api<DoorJson>("GET", "/api/door").catch(() => undefined); // every screen says so when the server is off
      if (current && reply) setState(reply.status === 200 ? reply.body : null);
    };
    void look();
    const timer = setInterval(() => void look(), LOOK_EVERY_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, []);

  const set = useCallback(async (open: boolean) => {
    try {
      const { status, body } = await api<DoorJson & { reason?: string }>("POST", "/api/door", { body: { open } });
      if (status === 200) setState(body);
      setProblem(status === 200 ? null : body?.reason === "no-network" ? NO_NETWORK : httpProblem(status));
    } catch (error) {
      setProblem(describe(error));
    }
  }, []);

  return { state, problem, set };
}
