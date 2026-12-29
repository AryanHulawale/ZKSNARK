// A copy of the dashboard on the screen: saving one, and loading one in another browser
// (copy.ts has what they do).

import { useState } from "react";
import { newPassphrase, passphraseProblem } from "#core/sealed.ts";
import type { AccountJson } from "#core/wire.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { saveFile } from "../shared/files.ts";
import { isoDay, isoDayText, plural } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { OpenSealed } from "../shared/OpenSealed.tsx";
import { NewPassphrase } from "../shared/Passphrase.tsx";
import { say } from "../shared/toast.tsx";
import { copyFile, readCopy, takeCopy } from "./copy.ts";
import { storage } from "./signer.ts";

type Props = { me: AccountJson; onClose: () => void };

export function SaveCopy({ me, onClose }: Props) {
  const [passphrase, setPassphrase] = useState(newPassphrase);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setProblem(null);
    try {
      const { name, text } = await copyFile(storage, me.verifierId, passphrase, { name: me.name, server: location.origin, today: isoDay(new Date()) });
      saveFile(name, text);
      say(`${name} is in your downloads`);
      onClose();
    } catch (error) {
      setProblem(describe(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Save a copy of this dashboard"
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" onClick={() => void save()} disabled={busy || passphraseProblem(passphrase) !== undefined}>
            {busy ? <span className="spinner" /> : <Icon name="download" />}
            Save the file
          </button>
        </>
      }
    >
      <p className="dialog-lead">Your people with their invitations, and your rounds, taken and planned. Nobody can read them without the passphrase.</p>
      <NewPassphrase value={passphrase} onChange={setPassphrase} />
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

export function LoadCopy({ me, onLoaded, onClose }: Props & { onLoaded: () => void }) {
  return (
    <OpenSealed
      title="Load a copy of a dashboard"
      box={{ icon: "people", title: "A copy saved in another browser", hint: `Its name begins with queryguard-${me.verifierId}.` }}
      about={(text) => {
        const { verifierId, name, made } = readCopy(text);
        return [["Dashboard", name || verifierId], ["Saved", isoDayText(made)]];
      }}
      yes="Add what's in it"
      onOpen={async (text, passphrase) => {
        const { people, rounds } = await takeCopy(storage, me.verifierId, text, passphrase);
        const added = [people > 0 && plural(people, "person", "people"), rounds > 0 && plural(rounds, "round")].filter(Boolean);
        say(added.length === 0 ? "Everything in it is here already" : `Added ${added.join(" and ")}`);
        onLoaded();
        onClose();
      }}
      onClose={onClose}
    />
  );
}
