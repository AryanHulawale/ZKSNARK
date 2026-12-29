// Who is signed in, and whether the rules in force let them ask with the key in this
// browser. If they don't, what to do about it.

import { useState, type ReactNode } from "react";
import type { DeviceKeys } from "#core/device.ts";
import type { AccountJson } from "#core/wire.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { day, dayClock } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { EmptySeal, Seal } from "../shared/Seal.tsx";
import { serverNow } from "../shared/time.ts";
import { LoadCopy, SaveCopy } from "./CopyDialogs.tsx";
import type { Rules } from "./rules.ts";

type Because = "bad-rules" | "no-key" | "no-rules" | "waiting" | "other-key" | "expired";
type No = { may: false; because: Because; approved?: string; until?: number };
export type Standing = { may: true; until: number } | No;

export function standingOf(me: AccountJson, keys: DeviceKeys | null, rules: Rules): Standing {
  const credential = rules.registry?.verifiers.find((v) => v.verifierId === me.verifierId);
  if (rules.problem) return { may: false, because: "bad-rules" };
  if (!keys) return { may: false, because: "no-key", approved: credential?.publicKey };
  if (!rules.registry) return { may: false, because: "no-rules" };
  if (!credential) return { may: false, because: "waiting" };
  if (credential.publicKey !== keys.publicKey) return { may: false, because: "other-key", approved: credential.publicKey };
  if (credential.expiresAt <= serverNow()) return { may: false, because: "expired", until: credential.expiresAt };
  return { may: true, until: credential.expiresAt };
}

type About = { rules: Rules; me: AccountJson; keys: DeviceKeys | null };

const RulesSeal = ({ rules: { registry }, size }: { rules: Rules; size: number }) =>
  registry ? <Seal value={registry.signature} size={size} detail={size < 60 ? "small" : undefined} label={`Seal of edition ${registry.version}`} /> : <EmptySeal size={size} />;

type AccountProps = About & { standing: Standing; onSignOut?: () => void; onCopyLoaded?: () => void };

// The account, at the top of every page. It opens on the approval behind it. With
// `onCopyLoaded`, what this browser keeps can be taken to another one and back.
export function Account({ standing, onSignOut, onCopyLoaded, ...about }: AccountProps) {
  const { rules, me, keys } = about;
  const { registry, authorizer } = rules;
  const [open, setOpen] = useState<"account" | "save" | "load" | null>(null);
  const close = () => setOpen(null);
  const purposes = registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes;
  return (
    <>
      <button className="account" aria-haspopup="dialog" onClick={() => setOpen("account")}>
        <RulesSeal rules={rules} size={36} />
        <span>
          <strong>{me.name}</strong>
          <span className="sub">{standing.may ? `May ask until ${day(standing.until)}` : "May not ask"}</span>
        </span>
        <Icon name="chevron" size={16} />
      </button>
      {open === "save" && <SaveCopy me={me} onClose={close} />}
      {open === "load" && onCopyLoaded && <LoadCopy me={me} onLoaded={onCopyLoaded} onClose={close} />}
      {open === "account" && (
        <Dialog
          title={me.name}
          onClose={close}
          foot={
            <>
              {onSignOut && (
                <button className="button secondary" onClick={onSignOut}>
                  <Icon name="leave" />
                  Sign out
                </button>
              )}
              <button className="button" onClick={close}>
                Done
              </button>
            </>
          }
        >
          <div className="account-seal">
            <RulesSeal rules={rules} size={132} />
            <p>
              <strong>{registry ? `Edition ${registry.version} of the rules` : "No rules in force"}</strong>
              {registry && <span className="sub">Every phone that has this edition shows the same seal.</span>}
            </p>
          </div>
          <dl className="facts">
            <Fact name="Organisation">{me.organisation}</Fact>
            <Fact name="May ask">{standing.may ? `Until ${day(standing.until)}` : "Not now"}</Fact>
            {purposes && <Fact name="For">{purposes.join(", ")}</Fact>}
            {keys && (
              <Fact name="Your key">
                <Fingerprint of={keys.publicKey} />
              </Fact>
            )}
            {registry && <Fact name="Published">{dayClock(registry.issuedAt)}</Fact>}
            {authorizer && (
              <Fact name="Admin's key">
                <Fingerprint of={authorizer} />
              </Fact>
            )}
          </dl>
          {onCopyLoaded && (
            <div className="account-copy">
              <p className="quiet small">Your people and rounds are only in this browser. To go on in another one, take a copy there.</p>
              <div className="actions">
                <button className="button secondary compact" onClick={() => setOpen("save")}>
                  <Icon name="download" />
                  Save a copy
                </button>
                <button className="button secondary compact" onClick={() => setOpen("load")}>
                  <Icon name="upload" />
                  Load a copy
                </button>
              </div>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

export function Blocked({ standing, rules, me, keys, onMakeKey, onSendKey }: About & { standing: No; onMakeKey: () => void; onSendKey: () => void }) {
  const mine = keys && (
    <p className="your-key">
      <Fingerprint of={keys.publicKey} />
    </p>
  );
  // Another browser signed in since and sent in its key, so that is the one the admin sees.
  const reclaim = keys && me.publicKey !== keys.publicKey && (
    <p>
      The admin sees another browser's key for you.{" "}
      <button className="text-button" onClick={onSendKey}>
        Send them this browser's key instead
      </button>
      . If that browser isn't yours, someone else has your token: ask the admin for a new one.
    </p>
  );

  const [title, body] = ((): [string, ReactNode] => {
    switch (standing.because) {
      case "bad-rules":
        return ["The rules on this server can't be trusted", <p>{rules.problem}</p>];
      case "no-key":
        return [
          "Another browser holds this account's key",
          <>
            <p>
              To ask from this one, make a new key and have the admin approve it.
              {standing.approved && " After that the other browser can't ask any more."}
            </p>
            <div className="actions">
              <button className="button" onClick={onMakeKey}>
                Make a key in this browser
              </button>
            </div>
          </>,
        ];
      case "no-rules":
        return [
          "Waiting for the first rules",
          <>
            <p>The admin has to publish the zones and approve your key before you can ask. When they call, read this out to them:</p>
            {mine}
            {reclaim}
          </>,
        ];
      case "waiting":
        return [
          "Waiting for the admin to approve your key",
          <>
            <p>Read it out to them. They check it against the one on their screen before they approve it.</p>
            {mine}
            {reclaim}
          </>,
        ];
      case "other-key":
        return [
          "The admin approved a different key",
          <>
            <p>
              They approved <Fingerprint of={standing.approved!} />. Ask from the browser that has that key, or have them approve this one:
            </p>
            {mine}
            {reclaim}
          </>,
        ];
      case "expired":
        return [`Your approval ran out on ${day(standing.until!)}`, <p>Ask the admin to extend it.</p>];
    }
  })();

  return (
    <section className="plate" role="status">
      <RulesSeal rules={rules} size={132} />
      <div>
        <h2>{title}</h2>
        {body}
      </div>
    </section>
  );
}
