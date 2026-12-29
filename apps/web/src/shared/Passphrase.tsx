// A passphrase for a new file. It is made up already, and shown: a file that nobody can open
// any more is worse than one that somebody read over a shoulder.

import { useId } from "react";
import { newPassphrase, passphraseProblem } from "#core/sealed.ts";
import { Icon } from "./Icon.tsx";
import { copy } from "./toast.tsx";

export function NewPassphrase({ value, onChange }: { value: string; onChange: (passphrase: string) => void }) {
  const id = useId();
  const problem = passphraseProblem(value);
  return (
    <div className="field">
      <label htmlFor={id}>Passphrase</label>
      <div className="with-buttons">
        <input id={id} className="id" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="button secondary square" aria-label="Copy the passphrase" onClick={() => void copy(value, "Passphrase")}>
          <Icon name="copy" />
        </button>
        <button type="button" className="button secondary square" aria-label="Make up another passphrase" onClick={() => onChange(newPassphrase())}>
          <Icon name="refresh" />
        </button>
      </div>
      <p className="quiet small">{problem ?? "Write it down, or put it in your password manager. You can also type one of your own. Without it nobody can open the file."}</p>
    </div>
  );
}
