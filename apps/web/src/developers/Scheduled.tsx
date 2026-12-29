import { Link } from "../router.tsx";
import { Code } from "../shared/Code.tsx";
import { Card, PageHead } from "../shared/ui.tsx";
import { OwnServer } from "./DevelopersScreen.tsx";
import { Step } from "./FirstSteps.tsx";
import type { Here } from "./here.ts";
import { CLIENT, COMMANDS, commandSamples } from "./samples.ts";

export function Scheduled({ here: { server, zone, admin } }: { here: Here }) {
  const { settings, steps, windows, cron } = commandSamples(server, { zone, admin });
  return (
    <>
      <PageHead title="Scheduled tasks">The client is also a command. Any computer that is on at the time can run it: at 9:35 on every working day, for example, to save who was there.</PageHead>
      <div className="stack">
        <OwnServer />
        <Card title="Set it up once">
          <ol className="dev-steps">
            <Step title="Follow the first steps">
              <p>
                Get an account for the program and <Link to="/developers">save the client</Link> in a folder, with this file next to it.
              </p>
              <Code samples={[{ name: "queryguard.env", text: settings, language: "shell" }]} />
            </Step>
            <Step title="Make its key, and have the admin approve it">
              <Code samples={[{ name: "Command", text: steps[0], language: "shell" }]} />
            </Step>
            <Step title="See that it works">
              <Code samples={[{ name: "What it may ask", text: steps[1], language: "shell" }]} />
              <Code samples={[{ name: "The last half hour", text: steps[2], language: "shell" }]} />
            </Step>
          </ol>
        </Card>
        <Card title="Run it every working day" about="It asks about 9:00 to 9:30, and saves a table named after the day.">
          <Code
            wrap
            samples={[
              { name: "Windows", text: windows, language: "shell" },
              { name: "Linux and macOS", text: cron, language: "shell" },
            ]}
          />
          <p className="quiet small after-code">
            On Windows, run it once in a terminal. On the others, add it with <code>crontab -e</code>. Put in your own folder. It ends with status 0 if everybody was asked, and 1 if something went
            wrong.
          </p>
        </Card>
        <Card title="Everything it does" about={<code>{`node ${CLIENT} help`}</code>} flush>
          <div className="table-scroll">
            <table className="table commands">
              <thead>
                <tr>
                  <th scope="col">Command</th>
                  <th scope="col">What it does</th>
                </tr>
              </thead>
              <tbody>
                {COMMANDS.map(([name, what]) => (
                  <tr key={name}>
                    <td>
                      <code>{name}</code>
                    </td>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
