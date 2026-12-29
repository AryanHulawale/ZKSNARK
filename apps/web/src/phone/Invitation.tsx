// A verifier's invitation, opened from its link: who wants to ask, what for, and what it will
// know. Its name comes from the rules the admin signed, never from the link.

import type { Invite } from "#core/invite.ts";
import { plural } from "../shared/format.ts";
import { say } from "../shared/toast.tsx";
import { Card } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";

export function Invitation({ invited, s, engine }: { invited: Invite; s: Snapshot; engine: PhoneEngine }) {
  const { registry } = s.rules;
  const verifier = registry?.verifiers.find((v) => v.verifierId === invited.verifierId && v.expiresAt * 1000 > Date.now());

  if (!registry || !verifier) {
    return (
      <Card
        title="You have an invitation"
        actions={
          <button className="button secondary" onClick={() => void engine.turnDown()}>
            Throw it away
          </button>
        }
      >
        <p>
          It's from <strong>{invited.verifierId}</strong>, which the admin hasn't approved{registry ? "" : " yet, because there are no rules"}. Your phone keeps the
          invitation and asks you as soon as that has happened.
        </p>
      </Card>
    );
  }

  async function accept() {
    await engine.accept();
    say(`${verifier!.name} may ask this phone now.`);
  }

  const { budget } = registry.policy;
  return (
    <Card title={`${verifier.name} invites you`} about={verifier.organisation === verifier.name ? undefined : `It belongs to ${verifier.organisation}.`}>
      <ul className="invitation">
        <li>
          It may ask whether you were in one of the zones on the Privacy tab, for {verifier.purposes.join(", ")}, up to {plural(budget, "time")} in 24 hours.
        </li>
        <li>It never gets your location. It gets a proof that you were there, or none.</li>
        <li>It will know that this phone is the one it invited, so it knows whose it is.</li>
        <li>You can stop it at any time, under Privacy.</li>
      </ul>
      <div className="actions">
        <button className="button" onClick={() => void accept()}>
          Let it ask
        </button>
        <button className="button secondary" onClick={() => void engine.turnDown()}>
          Not now
        </button>
      </div>
    </Card>
  );
}
