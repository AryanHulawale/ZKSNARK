// Everything there is about this phone, to save or to delete, here and on the server.

import { useState } from "react";
import { keepingFor } from "#core/keeping.ts";
import type { ErasedJson } from "#core/wire.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { day, lasting, plural } from "../shared/format.ts";
import { saveFile } from "../shared/files.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Card, Gate, Note } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";

export function YourData({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const { phone, batches, answers } = keepingFor(s.rules.registry?.policy);

  async function save() {
    const { file, whole } = await engine.keepsake();
    saveFile("queryguard-my-phone.json", JSON.stringify(file, null, 2));
    setSaved(whole ? "Saved, with everything the server has about this phone." : "Saved, but without what the server has: it couldn't be asked. Try again when it's back.");
  }

  return (
    <Card title="Your data">
      <p>
        Where you were is only in this browser, and only for the last {lasting(phone)}. The server keeps the seals for {lasting(batches)}, and who asked what
        and what came of it for {lasting(answers)}.
      </p>
      <div className="actions">
        <button className="button secondary" onClick={() => void save()}>
          <Icon name="download" />
          Save it all
        </button>
        <button className="button quiet" onClick={() => setAsking(true)}>
          <Icon name="trash" />
          Forget this phone
        </button>
      </div>
      <p className="small quiet" role="status">
        {saved ?? "The file shows where you were, so keep it to yourself."}
      </p>
      <p className="small quiet">
        This phone's id <span className="id">{s.deviceId}</span>
      </p>
      {asking && <Forget engine={engine} answers={lasting(answers)} onKeep={() => setAsking(false)} />}
    </Card>
  );
}

function Forget({ engine, answers, onKeep }: { engine: PhoneEngine; answers: string; onKeep: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function forget(onlyHere: boolean) {
    setBusy(true);
    setProblem(null);
    try {
      await engine.forget(onlyHere);
    } catch (error) {
      setProblem(describe(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Forget this phone for good?"
      onClose={onKeep}
      foot={
        <>
          <button className="button secondary" onClick={onKeep} disabled={busy}>
            Keep it
          </button>
          <button className="button danger" onClick={() => void forget(false)} disabled={busy}>
            {busy && <span className="spinner" />}
            {problem ? "Try again" : "Forget this phone"}
          </button>
        </>
      }
    >
      <ul className="forget">
        <li>In this browser that deletes its keys, where it was, and what each organisation was told.</li>
        <li>On the server it deletes whom you let ask, and the seals of its batches.</li>
        <li>The answers it gave stay with those who asked, for {answers}.</li>
      </ul>
      <p>It then starts again as a new phone. Nobody may ask that one until you allow it, and its limits start afresh.</p>
      {problem && (
        <Note
          tone="bad"
          alert
          actions={
            <button className="text-button danger" onClick={() => void forget(true)} disabled={busy}>
              Forget it only in this browser
            </button>
          }
        >
          <p>{problem} Nothing was deleted.</p>
          <p className="small">You can forget it only here. The server then keeps what it has for good: only this phone's key could have that deleted.</p>
        </Note>
      )}
    </Dialog>
  );
}

// What is left of a phone once it is forgotten.
export function Forgotten({ erased }: { erased: ErasedJson | null }) {
  return (
    <Gate title="This phone is forgotten">
      <p>Its keys, and everything it knew about you, are deleted from this browser.</p>
      <p>{erased ? erasedText(erased) : "The server wasn't asked, so it still has its part."}</p>
      <div className="actions">
        <button className="button" onClick={() => location.reload()}>
          Start as a new phone
        </button>
      </div>
    </Gate>
  );
}

function erasedText({ permissions, batches, answers, until }: ErasedJson): string {
  const deleted = `On the server, ${plural(permissions, "permission")} and ${plural(batches, "seal")} were deleted, and its log no longer says which phone they were about.`;
  if (answers === 0 || until === null) return deleted;
  return `${deleted} ${plural(answers, "question")} and what came of ${answers === 1 ? "it stays" : "them stay"} with whoever asked, until ${day(until)}.`;
}
