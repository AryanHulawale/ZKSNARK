// The first time a real phone opens the app: nothing is recorded until its owner has seen
// what will be, by the rules this server has, and has chosen.

import { useEffect, useState } from "react";
import { verifyRegistry, type Registry } from "#core/registry.ts";
import type { RegistryJson } from "#core/wire.ts";
import { get } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import type { Mode } from "./engine.ts";
import { Notice, useLanguage } from "./Notice.tsx";
import { NOTICE } from "./noticeText.ts";
import "./phone.css";

export function Welcome({ onStart }: { onStart: (mode: Mode) => void }) {
  const [language, setLanguage] = useLanguage();
  const rules = useRulesOnOffer();
  const words = NOTICE[language];
  return (
    <main className="page narrow welcome">
      <h1 lang={language}>{words.title}</h1>
      <Notice rules={rules} language={language} onLanguage={setLanguage} />
      <div className="welcome-choices" lang={language}>
        <button className="button wide" onClick={() => onStart("gps")}>
          <Icon name="pin" />
          {words.gps}
        </button>
        <button className="button secondary wide" onClick={() => onStart("simulated")}>
          {words.simulated}
        </button>
      </div>
    </main>
  );
}

// The rules this phone would take on, if their admin did sign them.
function useRulesOnOffer(): Registry | null {
  const [rules, setRules] = useState<Registry | null>(null);
  useEffect(() => {
    let current = true;
    void (async () => {
      const { authorizer, registry } = await get<RegistryJson>("/api/registry");
      if (current && authorizer && registry && (await verifyRegistry(authorizer, registry))) setRules(registry);
    })().catch(() => undefined); // the notice then says what holds without any
    return () => void (current = false);
  }, []);
  return rules;
}
