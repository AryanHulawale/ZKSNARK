// "Set this server up": an industry's limits and words, filled into the admin's draft. As
// with every change to the rules, nothing counts until the admin publishes it.

import { useEffect, useId, useState, type FormEvent } from "react";
import { changesBetween, type Draft } from "#core/draft.ts";
import { ABOUT_LENGTH } from "#core/registry.ts";
import type { RegistryJson } from "#core/wire.ts";
import { currentDraft, lastEdition, openAuthorizer, saveDraft, saveIndustry } from "../admin/authorizer.ts";
import { go, Link } from "../router.tsx";
import { ChangeList } from "../shared/ChangeList.tsx";
import { listed } from "../shared/changes.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { describe } from "../shared/http.ts";
import { say } from "../shared/toast.tsx";
import type { Industry } from "./list.ts";
import { SETUPS, setUpFor } from "./setups.ts";

type Opened = { at: "opening" } | { at: "failed"; problem: string } | { at: "not-admin"; taken: boolean } | { at: "ready"; rules: RegistryJson; draft: Draft };

async function open(): Promise<Opened> {
  try {
    const opened = await openAuthorizer();
    if (opened.at === "setup") return { at: "not-admin", taken: opened.current !== null };
    return { at: "ready", rules: opened.rules, draft: await currentDraft(opened.rules) };
  } catch (error) {
    return { at: "failed", problem: describe(error) };
  }
}

type Props = { industry: Industry; onClose: () => void };

const titleFor = ({ name }: Industry) => `Set up for ${name.charAt(0).toLowerCase()}${name.slice(1)}`;

export function SetUp({ industry, onClose }: Props) {
  const [opened, setOpened] = useState<Opened>({ at: "opening" });
  useEffect(() => void open().then(setOpened), []);
  if (opened.at === "ready") return <FillIn industry={industry} rules={opened.rules} draft={opened.draft} onClose={onClose} />;
  return (
    <Dialog
      title={titleFor(industry)}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Close
          </button>
          {opened.at === "not-admin" && (
            <Link className="button" to="/admin">
              Open the Admin screen
            </Link>
          )}
        </>
      }
    >
      {opened.at === "opening" && (
        <p role="status">
          <span className="spinner" /> Opening the admin's key…
        </p>
      )}
      {opened.at === "failed" && (
        <p className="error" role="alert">
          {opened.problem}
        </p>
      )}
      {opened.at === "not-admin" && (
        <p>
          {opened.taken
            ? "Another browser is this server's admin, and only the admin can change its limits. Do this there, or take over on the Admin screen first."
            : "This server has no admin yet. Set one up on the Admin screen, then come back."}
        </p>
      )}
    </Dialog>
  );
}

function FillIn({ industry, rules, draft, onClose }: Props & { rules: RegistryJson; draft: Draft }) {
  const setup = SETUPS[industry.id];
  const id = useId();
  const [who, setWho] = useState({ name: draft.about?.name ?? "", contact: draft.about?.contact ?? "", notice: draft.about?.notice ?? setup.notice });
  const [error, setError] = useState<string | null>(null);
  const given = [who.name, who.contact].filter((s) => s.trim() !== "").length;
  const next = setUpFor(draft, setup, given > 0 ? who : undefined);
  const changes = changesBetween(draft, next).map(listed);

  const field = (key: keyof typeof who) => ({
    id: `${id}-${key}`,
    maxLength: ABOUT_LENGTH[key],
    value: who[key],
    onChange: (e: { target: { value: string } }) => setWho({ ...who, [key]: e.target.value }),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (given === 1) return setError("Give both a name and how to reach you, or leave both empty for now.");
    try {
      await saveDraft(lastEdition(rules), next);
      await saveIndustry(industry.id);
    } catch (e) {
      return setError(describe(e));
    }
    if (changes.length > 0) say("Filled in. Nothing counts until you publish it.");
    go("/admin/limits");
  }

  return (
    <Dialog
      title={titleFor(industry)}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form={id}>
            {changes.length > 0 ? "Fill them in" : "Go to the limits"}
          </button>
        </>
      }
    >
      <form id={id} onSubmit={submit}>
        <p className="dialog-lead">Every phone shows its owner who runs this, before it records anything.</p>
        <div className="field">
          <label htmlFor={`${id}-name`}>Name of the organisation</label>
          <input type="text" autoComplete="organization" {...field("name")} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-contact`}>How to reach whoever answers for people's data</label>
          <input type="text" placeholder="An email address or a phone number" {...field("contact")} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-notice`}>What else they should know</label>
          <textarea rows={5} {...field("notice")} />
        </div>
      </form>
      <h3 className="industry-changes">{changes.length > 0 ? "This changes" : "Nothing to change"}</h3>
      {changes.length > 0 ? <ChangeList changes={changes} /> : <p className="quiet">This server's limits are set up like that already.</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
