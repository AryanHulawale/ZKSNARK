// The first time a real phone opens the app: nothing is recorded until its owner has seen
// what will be, and has chosen.

import { Icon } from "../shared/Icon.tsx";
import type { Mode } from "./engine.ts";
import { Notice, useLanguage } from "./Notice.tsx";
import { NOTICE } from "./noticeText.ts";
import "./phone.css";

export function Welcome({ onStart }: { onStart: (mode: Mode) => void }) {
  const [language, setLanguage] = useLanguage();
  const words = NOTICE[language];
  return (
    <main className="page narrow welcome">
      <h1 lang={language}>{words.title}</h1>
      <Notice language={language} onLanguage={setLanguage} />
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
