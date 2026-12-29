// The notice (noticeText.ts), in the language its reader picks, and who runs this.

import { useState } from "react";
import { keepingFor } from "#core/keeping.ts";
import type { Registry } from "#core/registry.ts";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { LANGUAGES, noticeItems, type Language } from "./noticeText.ts";

// One for each item, in the notice's order.
const ICONS: readonly IconName[] = ["pin", "phone", "lock", "log", "people", "verified", "limits", "info"];

export function useLanguage() {
  return useState<Language>(() => LANGUAGES.find(([code]) => navigator.language.toLowerCase().startsWith(code))?.[0] ?? "en");
}

export function Notice({ rules, language, onLanguage }: { rules: Registry | null; language: Language; onLanguage: (language: Language) => void }) {
  return (
    <>
      <RunBy rules={rules} />
      <Segmented label="Language of this notice" name="language" full value={language} options={LANGUAGES} onChange={onLanguage} />
      <dl className="notice-items" lang={language}>
        {noticeItems(language, keepingFor(rules?.policy)).map(([name, text], i) => (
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

// In the admin's own words, whatever language those are in.
function RunBy({ rules }: { rules: Registry | null }) {
  if (!rules?.about) return null;
  const { name, contact, notice } = rules.about;
  return (
    <div className="run-by">
      <Icon name="people" />
      <p>
        <strong>{name}</strong> runs this. Reach them at {contact}.
      </p>
      {notice && <p className="run-by-notice">{notice}</p>}
    </div>
  );
}
