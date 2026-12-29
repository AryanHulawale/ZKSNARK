import { Link } from "../router.tsx";
import { Code } from "../shared/Code.tsx";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { hosted } from "../shared/space.ts";
import { Card, PageHead } from "../shared/ui.tsx";
import { OwnServer } from "./DevelopersScreen.tsx";
import type { Here } from "./here.ts";
import { hookPython, hookSample, messages } from "./samples.ts";

const DELIVERY: readonly (readonly [IconName, string, string])[] = [
  ["check", "Answer within 15 seconds", "Any status from 200 to 299 says that you have the message. Do slow work afterwards."],
  ["refresh", "What fails comes again", "After 5 seconds, 5 minutes, half an hour and so on: ten tries in about three days."],
  ["copy", "A message can come twice", "Its webhook-id stays the same, so you can tell and leave out the second one."],
  ["pause", "After five days without success it stops", "A test message from the Connect page starts it again, as soon as one gets through."],
];

const pretty = (message: object) => JSON.stringify(message, null, 2);

export function Webhooks({ here: { server } }: { here: Here }) {
  return (
    <>
      <PageHead
        title="Webhooks"
        actions={
          !hosted && (
            <Link className="button" to="/verifier/connect">
              Set yours up
            </Link>
          )
        }
      >
        The server sends your system a message when an answer is in, so that it needn't keep asking.
      </PageHead>
      <div className="stack">
        <OwnServer />
        <Card title="What a message says" about="Which question ended, and how. It never says which phone it was about.">
          <Code
            samples={[
              { name: "Answer", text: pretty(messages["question.ended"]), language: "json" },
              { name: "Headcount", text: pretty(messages["headcount.closed"]), language: "json" },
              { name: "Test", text: pretty(messages.test), language: "json" },
            ]}
          />
          <p className="after-code">Fetch the answer with its id, and check that one: the message itself is only the server's word.</p>
        </Card>
        <Card title="Take it only from this server" about="Anybody can send something to your address. So every message is signed with the secret you got when you set the address.">
          <Code
            samples={[
              { name: "Node", text: hookSample(server), language: "js" },
              { name: "Python", text: hookPython(), language: "python" },
            ]}
          />
          <p className="quiet small after-code">
            The signatures follow{" "}
            <a href="https://www.standardwebhooks.com" target="_blank" rel="noreferrer">
              Standard Webhooks
            </a>
            , which has libraries for many other languages.
          </p>
        </Card>
        <Card title="How messages arrive" flush>
          <ul className="rows delivery">
            {DELIVERY.map(([icon, title, text]) => (
              <li key={title}>
                <Icon name={icon} />
                <div>
                  <strong>{title}</strong>
                  <span className="sub">{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
