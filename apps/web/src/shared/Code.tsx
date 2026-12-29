// A program's text, or a command, with a button that copies it. If there are several, as in
// two languages, with a choice between them.

import { useId, useState } from "react";
import { piecesOf, type Language } from "./code.ts";
import { Icon } from "./Icon.tsx";
import { Segmented } from "./Segmented.tsx";
import { copy } from "./toast.tsx";

export type Sample = { name: string; text: string; language: Language };

// `wrap` for a long command, which nobody wants to scroll through.
export function Code({ samples, wrap }: { samples: readonly Sample[]; wrap?: boolean }) {
  const id = useId();
  const [chosen, choose] = useState(samples[0].name);
  const { name, text, language } = samples.find((s) => s.name === chosen) ?? samples[0];
  const shown = text.trimEnd();
  return (
    <div className="code-box">
      <div className="code-head">
        {samples.length > 1 ? <Segmented label="Which one" name={id} value={name} options={samples.map((s) => [s.name, s.name] as const)} onChange={choose} /> : <span>{name}</span>}
        <button type="button" className="button quiet compact" aria-label={`Copy ${name}`} onClick={() => void copy(shown, name)}>
          <Icon name="copy" size={16} />
          Copy
        </button>
      </div>
      <pre className={wrap ? "code-text wrap" : "code-text"} tabIndex={0} role="group" aria-label={name}>
        <code>
          {piecesOf(shown, language).map(({ text, is }, i) =>
            is ? (
              <span key={i} className={`code-${is}`}>
                {text}
              </span>
            ) : (
              text
            ),
          )}
        </code>
      </pre>
    </div>
  );
}
