// The notice (noticeText.ts), in the language its reader picks.

import { useState } from "react";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { LANGUAGES, NOTICE, type Language } from "./noticeText.ts";

// One for each item, in the notice's order.
const ICONS: readonly IconName[] = ["pin", "phone", "lock", "log", "people", "verified", "limits", "info"];

export function useLanguage() {
  return useState<Language>(() => LANGUAGES.find(([code]) => navigator.language.toLowerCase().startsWith(code))?.[0] ?? "en");
}

export function Notice({ language, onLanguage }: { language: Language; onLanguage: (language: Language) => void }) {
  return (
    <>
      <Segmented label="Language of this notice" name="language" full value={language} options={LANGUAGES} onChange={onLanguage} />
      <dl className="notice-items" lang={language}>
        {NOTICE[language].items.map(([name, text], i) => (
          <div key={name}>
            <Icon name={ICONS[i]} />
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
