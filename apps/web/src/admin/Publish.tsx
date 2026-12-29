// What the draft would change, along the foot of every page of the console until it is
// published, and once more to read through before it is.

import { useState } from "react";
import { ChangeList } from "../shared/ChangeList.tsx";
import type { Listed } from "../shared/changes.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { plural } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";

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
          <ChangeList changes={changes} />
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
