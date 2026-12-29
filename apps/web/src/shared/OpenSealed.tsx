// Opening a sealed file: choosing it, reading what it says it is, and typing its passphrase.

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "./Dialog.tsx";
import { FileBox, openFile } from "./FilePick.tsx";
import { describe } from "./http.ts";
import type { IconName } from "./Icon.tsx";

type Props = {
  title: string;
  box: { icon: IconName; title: string; hint: string };
  about: (text: string) => [name: string, value: ReactNode][]; // throws on another kind of file
  yes: string;
  onOpen: (text: string, passphrase: string) => Promise<void>; // what it throws is shown
  onClose: () => void;
};

export function OpenSealed({ title, box, about, yes, onOpen, onClose }: Props) {
  const id = useId();
  const [file, setFile] = useState<{ text: string; about: [name: string, value: ReactNode][] } | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function take(picked: File) {
    setProblem(null);
    try {
      const { text } = await openFile(picked);
      setFile({ text, about: about(text) });
    } catch (error) {
      setProblem(describe(error));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      await onOpen(file.text, passphrase);
    } catch (error) {
      setProblem(describe(error));
      setBusy(false);
    }
  }

  const said = problem && (
    <p className="error" role="alert">
      {problem}
    </p>
  );
  if (!file) {
    return (
      <Dialog title={title} onClose={onClose}>
        {said}
        <FileBox icon={box.icon} title={box.title} accept=".json,application/json" onTake={(picked) => void take(picked)}>
          {box.hint}
        </FileBox>
      </Dialog>
    );
  }
  const another = () => {
    setProblem(null);
    setFile(null);
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={another}>
            Another file
          </button>
          <button className="button" type="submit" form={`${id}-form`} disabled={busy || !passphrase.trim()}>
            {busy && <span className="spinner" />}
            {yes}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={(event) => void submit(event)}>
        <dl className="facts">
          {file.about.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="field">
          <label htmlFor={id}>Its passphrase</label>
          <input id={id} type="password" autoComplete="off" spellCheck={false} autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
        </div>
        {said}
      </form>
    </Dialog>
  );
}
