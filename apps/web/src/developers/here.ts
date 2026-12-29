// What the examples are filled in with: this server's address, a zone from its rules, and the
// fingerprint of the key those are signed with.

import { useEffect, useState } from "react";
import { fingerprint } from "#core/device.ts";
import type { RegistryJson } from "#core/wire.ts";
import { get } from "../shared/http.ts";
import { hosted } from "../shared/space.ts";

export type Here = { server: string; zone?: string; admin?: string };

// Programs can't use the public website, so there the examples have an address of nobody's.
const SERVER = hosted ? "https://location.example.com" : location.origin;

export function useHere(): Here {
  const [rules, setRules] = useState<Omit<Here, "server">>({});
  useEffect(() => {
    if (hosted) return;
    void (async () => {
      const { authorizer, registry } = await get<RegistryJson>("/api/registry");
      const zones = registry?.zones ?? [];
      const zone = zones.find((z) => !z.siteKey) ?? zones[0];
      setRules({ zone: zone?.zoneId, admin: authorizer ? await fingerprint(authorizer) : undefined });
    })().catch(() => undefined); // the examples do without
  }, []);
  return { server: SERVER, ...rules };
}
