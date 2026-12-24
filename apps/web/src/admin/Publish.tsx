// What the draft would change, along the foot of every page of the console until it is
// published, and once more to read through before it is.

import { useState } from "react";
import type { Change } from "#core/draft.ts";
import type { Policy } from "#core/registry.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { day, metres, plural } from "../shared/format.ts";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { gridText, POLICY_NAMES } from "./Limits.tsx";

export type Listed = { icon: IconName; text: string };

const KIND_ICONS: Record<string, IconName> = { added: "plus", removed: "minus", changed: "edit" };

function policyValue(field: keyof Policy, value: Policy[keyof Policy]): string {
  if (field === "refusals") return value === "uniform" ? "read as no proof" : "say why";
  if (field === "budget") return `${value}`;
  if (field === "gridStep") return gridText(Number(value));
  return field === "pooledMetres" && value === 0 ? "no limit" : metres(Number(value));
}

export function listed(c: Change): Listed {
  if (c.what === "policy") return { icon: "limits", text: `${POLICY_NAMES[c.field]} from ${policyValue(c.field, c.from)} to ${policyValue(c.field, c.to)}` };
  const icon = KIND_ICONS[c.kind] ?? "edit";
  if (c.what === "zone") return { icon, text: `${c.item.name} ${c.kind}` };
  if (c.kind === "removed") return { icon, text: `${c.item.name} no longer approved` };
  return { icon, text: `${c.item.name} approved until ${day(c.item.expiresAt)}, for ${c.item.purposes.join(", ")}` };
}

type Props = { changes: Listed[]; next: number; problem: string | undefined; busy: boolean; onPublish: () => Promise<boolean>; onDiscard?: () => void };

export function PublishBar({ changes, next, problem, busy, onPublish, onDiscard }: Props) {
  const [reviewing, setReviewing] = useState(false);
  const first = changes[0].text;
  return (
    <aside className="publish" aria-label="Changes not published yet">
      <Icon name="edit" />
      <p>
        <strong>{plural(changes.length, "change")} not published yet</strong>
        <span className="sub">{changes.length === 1 ? first : `${first}, and ${changes.length - 1} more`}</span>
      </p>
      <div className="actions">
        {onDiscard && (
          <button className="button secondary" onClick={onDiscard} disabled={busy}>
            Discard
          </button>
        )}
        <button className="button" onClick={() => setReviewing(true)}>
          Review and publish
        </button>
      </div>
      {reviewing && (
        <Dialog
          title={`Publish edition ${next}`}
          onClose={() => setReviewing(false)}
          foot={
            <>
              <button className="button secondary" onClick={() => setReviewing(false)} disabled={busy}>
                Not yet
              </button>
              <button className="button" disabled={busy || problem !== undefined} onClick={() => void onPublish().then((done) => done && setReviewing(false))}>
                {busy && <span className="spinner" />}
                Publish edition {next}
              </button>
            </>
          }
        >
          <p className="quiet">This browser signs it. Every phone and dashboard takes it over the next time it looks.</p>
          <ul className="publish-changes">
            {changes.map(({ icon, text }) => (
              <li key={text}>
                <Icon name={icon} size={16} />
                {text}
              </li>
            ))}
          </ul>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
        </Dialog>
      )}
    </aside>
  );
}
