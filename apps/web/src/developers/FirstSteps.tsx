import type { ReactNode } from "react";
import { Link } from "../router.tsx";
import { Code } from "../shared/Code.tsx";
import { Icon } from "../shared/Icon.tsx";
import { onThisComputer } from "../shared/server.ts";
import { hosted } from "../shared/space.ts";
import { Badge, Card, PageHead, type Tone } from "../shared/ui.tsx";
import { OwnServer } from "./DevelopersScreen.tsx";
import type { Here } from "./here.ts";
import { askSample, CLIENT, commandSamples, readPython, readSample } from "./samples.ts";

const TYPES = "queryguard-client.d.mts";

const STATES: readonly (readonly [state: string, tone: Tone, what: string])[] = [
  ["proved", "good", "The phone was there, or elsewhere if you asked that. The proofs hold."],
  ["wider", "good", "Proved, but only for the wider zone around the circle you asked about."],
  ["denied", "wait", "The proofs hold, but the readings behind them aren't good enough to rely on."],
  ["refused", "info", "The phone's QueryGuard didn't let the question through."],
  ["no-proof", "plain", "None came. Nobody can tell whether the phone was elsewhere, off, or its owner said no."],
  ["invalid", "bad", "The server sent something that doesn't hold. Don't use it."],
  ["waiting", "plain", "No answer yet."],
];

export function FirstSteps({ here: { server, zone, admin } }: { here: Here }) {
  const command = commandSamples(server, { zone, admin });
  return (
    <>
      <PageHead title="Developers">
        Ask phones from your own software, read the answers, and be told when one is in. Every proof is checked on your side, so you needn't take the server's word.
      </PageHead>
      <div className="stack">
        <OwnServer />
        <Card title="Ask from a program" about="For Node 20 or later. It is one file, with nothing to install.">
          <ol className="dev-steps">
            <Step title="Get an account for the program">
              <p>
                An account has one key, and your browser holds your own account's. So the admin adds another one, under <Link to="/admin/verifiers">Verifiers</Link>, and gives you its token.
              </p>
            </Step>
            <Step title="Save the client">
              <p>Put it in the folder of your program.</p>
              {!hosted && (
                <div className="actions">
                  <a className="button" href={`/${CLIENT}`} download>
                    <Icon name="download" />
                    {CLIENT}
                  </a>
                  <a className="button secondary" href={`/${TYPES}`} download>
                    Types for TypeScript
                  </a>
                </div>
              )}
            </Step>
            <Step title="Write down the server and the token">
              <Code samples={[{ name: "queryguard.env", text: command.settings, language: "shell" }]} />
              {onThisComputer() && <p className="quiet small">This address works only for programs on this computer. Others need the one they reach this server by.</p>}
            </Step>
            <Step title="Make the program's key">
              <Code samples={[{ name: "Command", text: command.steps[0], language: "shell" }]} />
              <p>Tell the admin the fingerprint it prints. They compare it with the one on their screen, and approve the account.</p>
            </Step>
            <Step title="Invite the phones">
              <p>
                Each phone's owner decides who may ask. Sign in to the <Link to="/verifier/people">dashboard</Link> with the program's token, and send the invitations from its People page.
              </p>
            </Step>
            <Step title="Ask">
              <Code samples={[{ name: "ask.mjs", text: askSample(server, zone), language: "js" }]} />
              <Code samples={[{ name: "Run it", text: command.run, language: "shell" }]} />
            </Step>
          </ol>
        </Card>
        <Card title="Only read the answers" about="This takes a token and nothing else, so the one you sign in to the dashboard with will do.">
          <Code
            samples={[
              { name: "Node", text: readSample(server), language: "js" },
              { name: "Python", text: readPython(server), language: "python" },
            ]}
          />
          <p className="quiet small after-code">In Node the client checks every proof before you get the answer. In other languages, the state is what the server says.</p>
        </Card>
        <Card title="What an answer can be" flush>
          <ul className="rows answer-states">
            {STATES.map(([state, tone, what]) => (
              <li key={state}>
                <Badge tone={tone}>{state}</Badge>
                <span>{what}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

export const Step = ({ title, children }: { title: string; children: ReactNode }) => (
  <li>
    <h3>{title}</h3>
    {children}
  </li>
);
