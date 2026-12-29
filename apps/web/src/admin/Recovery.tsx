// The admin's recovery file on the screen: saving one, and going on from one in another
// browser (recovery.ts has what they do).

import { useCallback, useEffect, useState } from "react";
import { newPassphrase, passphraseProblem } from "#core/sealed.ts";
import { Dialog, Confirm } from "../shared/Dialog.tsx";
import { saveFile } from "../shared/files.ts";
import { isoDay, isoDayText } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { OpenSealed } from "../shared/OpenSealed.tsx";
import { NewPassphrase } from "../shared/Passphrase.tsx";
import { hosted } from "../shared/space.ts";
import { say } from "../shared/toast.tsx";
import { Card } from "../shared/ui.tsx";
import { storage } from "./authorizer.ts";
import { canBeCopied, closeKey, readRecoveryFile, recoveryFile, savedRecovery, takeRecoveryFile } from "./recovery.ts";

// `open`: the key can still be copied, so there is a file to save. `words`: how it stands.
export type Recovery = { open: boolean; words: string; reload: () => void };

export function useRecovery(): Recovery {
  const [now, setNow] = useState<{ open: boolean; made?: string } | null>(null);
  const reload = useCallback(() => void Promise.all([canBeCopied(storage), savedRecovery(storage)]).then(([open, made]) => setNow({ open, made })), []);
  useEffect(reload, [reload]);
  const words = hosted || !now ? "" : now.made ? `Its recovery file is from ${isoDayText(now.made)}.` : now.open ? "" : "It has no recovery file.";
  return { open: now?.open === true && !hosted, words, reload };
}

export function RecoveryCard({ recovery: { open, reload }, organisation }: { recovery: Recovery; organisation: string }) {
  const [asking, setAsking] = useState<"save" | "without" | null>(null);
  if (!open) return null;

  const close = async (made?: string) => {
    await closeKey(storage, made);
    setAsking(null);
    reload();
  };
  return (
    <>
      <Card
        title="Save a recovery file"
        about="The key that signs your rules is in this browser and nowhere else. If its data is cleared or the computer breaks, nobody can change the rules any more, and every phone's owner has to accept a new admin."
        foot={
          <>
            <button className="button" onClick={() => setAsking("save")}>
              <Icon name="download" />
              Save a recovery file
            </button>
            <button className="text-button" onClick={() => setAsking("without")}>
              Go on without one
            </button>
          </>
        }
      />
      {asking === "save" && <SaveDialog organisation={organisation} onSaved={(made) => void close(made).then(() => say("Recovery file saved"))} onClose={() => setAsking(null)} />}
      {asking === "without" && (
        <Confirm title="Go on without a recovery file?" yes="Go on without" danger onYes={() => void close()} onNo={() => setAsking(null)}>
          <p>From then on nobody can copy the key out of this browser, and neither can you. If it is lost, you set up a new admin with a code from the server.</p>
        </Confirm>
      )}
    </>
  );
}

function SaveDialog({ organisation, onSaved, onClose }: { organisation: string; onSaved: (made: string) => void; onClose: () => void }) {
  const [passphrase, setPassphrase] = useState(newPassphrase);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const today = isoDay(new Date());

  async function make() {
    setBusy(true);
    setProblem(null);
    try {
      const made = await recoveryFile(storage, passphrase, { server: location.origin, organisation, today });
      saveFile(made.name, made.text);
      setFile(made);
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setBusy(false);
    }
  }

  if (file) {
    return (
      <Dialog
        title="Do you have the file?"
        onClose={onClose}
        foot={
          <>
            <button className="button secondary" onClick={() => saveFile(file.name, file.text)}>
              Save it again
            </button>
            <button className="button" onClick={() => onSaved(today)}>
              I have the file
            </button>
          </>
        }
      >
        <p>
          Look for <code>{file.name}</code> in your downloads, and move it off this computer. Keep the passphrase somewhere else.
        </p>
        <p>Once you say that you have it, nobody can copy the key out of this browser any more.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title="Save a recovery file"
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" onClick={() => void make()} disabled={busy || passphraseProblem(passphrase) !== undefined}>
            {busy ? <span className="spinner" /> : <Icon name="download" />}
            Save the file
          </button>
        </>
      }
    >
      <p className="dialog-lead">Whoever has the file and its passphrase can go on as the admin in another browser.</p>
      <NewPassphrase value={passphrase} onChange={setPassphrase} />
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

// `current`: the key of the admin this server has now, or null.
export function UseRecovery({ current, onDone, onClose }: { current: string | null; onDone: () => void; onClose: () => void }) {
  return (
    <OpenSealed
      title="Use a recovery file"
      box={{ icon: "key", title: "The admin's recovery file", hint: "Its name begins with queryguard-admin." }}
      about={(text) => {
        const { organisation, key, made } = readRecoveryFile(text);
        return [...(organisation ? [["Organisation", organisation] as [string, string]] : []), ["Admin's key", <span className="id">{key}</span>], ["Saved", isoDayText(made)]];
      }}
      yes="Go on with this key"
      onOpen={async (text, passphrase) => {
        await takeRecoveryFile(storage, text, passphrase, current);
        say(current ? "You're the admin in this browser too" : "The key is here. Now make this browser the admin");
        onClose();
        onDone();
      }}
      onClose={onClose}
    />
  );
}
