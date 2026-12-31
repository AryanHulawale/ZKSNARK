// A real phone instead of a browser that plays one: let phones on the same network in, and
// show them where to go.

import { useState, type ReactNode } from "react";
import { Link } from "../router.tsx";
import { Copyable } from "../shared/Copyable.tsx";
import { useDoor } from "../shared/door.ts";
import { plural } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { QrCode } from "../shared/QrCode.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { onThisComputer } from "../shared/server.ts";
import { hosted, inThisBrowser, spaceLink } from "../shared/space.ts";
import { Badge, Card, Empty, Note, PageHead } from "../shared/ui.tsx";
import "./connect.css";

const USES = [
  ["/phone", "Phone"],
  ["/site", "Site screen"],
  ["/verifier", "Verifier"],
] as const;
type Use = (typeof USES)[number][0];

// Android Studio keeps adb in a folder that Windows doesn't look in by itself.
const ADB = navigator.userAgent.includes("Windows") ? '& "$env:LOCALAPPDATA\\Android\\Sdk\\platform-tools\\adb.exe"' : "adb";

const THEN: Record<Use, string> = {
  "/phone": "Choose to use its GPS, and allow the location when the phone asks.",
  "/site": "Give the screen a name. Then link it to a zone on the admin's Zones page, in the admin's browser.",
  "/verifier": "Sign in with the verifier's token, which the admin has.",
};

export function ConnectScreen() {
  if (!hosted) return <OverWifi />;
  return inThisBrowser() ? <NeedsAccount /> : <OverInternet />;
}

// Without an account everything stays in this browser, so no other device can be part of it.
const NeedsAccount = () => (
  <main className="page">
    <PageHead title="Use a real phone">Record on real phones, and ask them from any computer.</PageHead>
    <section className="card">
      <Empty
        icon="phone"
        title="Several devices need an account"
        actions={
          <>
            <Link className="button" to="/account">
              Create an account
            </Link>
            <Link className="button secondary" to="/phone">
              Try the phone on this device
            </Link>
          </>
        }
      >
        Without one, your zones, phones and answers are only in this browser. With one, any phone joins by scanning a code. The zones you made here come along.
      </Empty>
    </section>
  </main>
);

// On the public website a device needs only the link: it is on HTTPS, and names the organisation.
function OverInternet() {
  const [use, setUse] = useState<Use>("/phone");
  const link = spaceLink(use);
  return (
    <main className="page">
      <PageHead title="Use a real phone">Open QueryGuard on a phone or a tablet, in your organisation.</PageHead>
      <div className="stack">
        <div className="connect">
          <Card title="Scan this with the device">
            <div className="connect-code">
              <Segmented label="What the device is for" name="use" value={use} options={USES} full onChange={setUse} />
              <QrCode text={link} label="A code that opens QueryGuard in this organisation" />
              <Copyable value={link} what="Address" />
            </div>
          </Card>
          <Card title="On the device">
            <ol className="connect-steps">
              <li>Point its camera at the code, and open the link.</li>
              <li>{THEN[use]}</li>
            </ol>
          </Card>
        </div>
        <Note>Everyone with this link can add a phone to your organisation. Nobody can change its rules without an admin's password. Give it only to people you trust.</Note>
      </div>
    </main>
  );
}

function OverWifi() {
  const { state, problem, set } = useDoor();
  const [busy, setBusy] = useState(false);
  const open = state?.open;

  async function turn(to: boolean) {
    setBusy(true);
    await set(to);
    setBusy(false);
  }

  return (
    <main className="page">
      <PageHead
        title="Use a real phone"
        actions={
          open && (
            <>
              <Badge tone={open.visitors > 0 ? "good" : "info"} icon="signal">
                {open.visitors === 0 ? "Open, waiting for a device" : `${plural(open.visitors, "device has", "devices have")} come in`}
              </Badge>
              <button className="button secondary" disabled={busy} onClick={() => void turn(false)}>
                Stop letting phones in
              </button>
            </>
          )
        }
      >
        Open QueryGuard on a phone or a tablet that is on the same Wi-Fi as this computer.
      </PageHead>
      <div className="stack">
        {problem && (
          <Note tone="bad" alert>
            {problem}
          </Note>
        )}
        {state === undefined && <p className="quiet">Asking the server…</p>}
        {state === null && <NotFromHere />}
        {open === null && (
          <section className="card">
            <Empty
              icon="lock"
              title="Only this computer can open QueryGuard"
              actions={
                <button className="button" disabled={busy} onClick={() => void turn(true)}>
                  {busy ? <span className="spinner" /> : <Icon name="qr" />}
                  {busy ? "Opening…" : "Let phones in"}
                </button>
              }
            >
              Letting phones in opens a second address, over HTTPS, for devices on the same Wi-Fi. It stays open until you close it or stop the server.
            </Empty>
            <p className="card-foot quiet small">If Windows asks whether Node.js may use the network, allow it. Otherwise no phone gets through.</p>
          </section>
        )}
        {open && <Open {...open} />}
      </div>
    </main>
  );
}

function NotFromHere() {
  if (onThisComputer()) {
    return (
      <Note>
        This works once QueryGuard is started with <code>npm start</code>. Stop <code>npm run dev</code>, run <code>npm start</code> in the queryguard
        folder, and open the address it shows.
      </Note>
    );
  }
  return (
    <Note
      tone="good"
      actions={
        <Link className="button compact" to="/phone">
          Open the phone screen
        </Link>
      }
    >
      This device is in already. To let another one in, open this screen on the computer that runs QueryGuard.
    </Note>
  );
}

function Open({ addresses, fingerprint }: { addresses: string[]; fingerprint: string }) {
  const [use, setUse] = useState<Use>("/phone");
  const [chosen, setChosen] = useState<string | null>(null);
  const address = chosen && addresses.includes(chosen) ? chosen : addresses[0];
  const link = address + use;
  const port = location.port || "80";
  return (
    <>
      <div className="connect">
        <Card title="Scan this with the device">
          <div className="connect-code">
            <Segmented label="What the device is for" name="use" value={use} options={USES} full onChange={setUse} />
            <QrCode text={link} label={`A code that opens ${link}`} />
            <Copyable value={link} what="Address" />
          </div>
        </Card>
        <Card title="On the device">
          <ol className="connect-steps">
            <li>Put it on the same Wi-Fi as this computer.</li>
            <li>Point its camera at the code, and open the link.</li>
            <li>
              Go past the warning that the connection isn't private. This computer made its certificate itself, so no company vouches for it.
              <dl className="connect-warning">
                <div>
                  <dt>Android</dt>
                  <dd>Tap Advanced, then Proceed.</dd>
                </div>
                <div>
                  <dt>iPhone</dt>
                  <dd>Tap Show Details, then visit this website.</dd>
                </div>
              </dl>
            </li>
            <li>{THEN[use]}</li>
          </ol>
        </Card>
      </div>
      <Card title="If it doesn't work" flush>
        <ul className="rows">
          <li>
            <Fold title="The page doesn't open on the phone">
              <ul>
                <li>
                  College and office Wi-Fi often keeps devices apart. Turn on the phone's hotspot and connect this computer to it. The code here changes by
                  itself.
                </li>
                <li>Windows may be blocking Node.js. In Windows Security, under Firewall &amp; network protection, allow it through the firewall.</li>
                {addresses.length > 1 && <li>This computer has {addresses.length} addresses. Try another one:</li>}
              </ul>
              {addresses.length > 1 && (
                <Segmented
                  label="Which address"
                  name="address"
                  value={address}
                  options={addresses.map((a) => [a, new URL(a).hostname] as const)}
                  onChange={setChosen}
                />
              )}
            </Fold>
          </li>
          <li>
            <Fold title="Use a cable instead of Wi-Fi (Android)">
              <p>
                Turn on USB debugging on the phone and connect it. Run this in a terminal on this computer, with Android Studio installed:
              </p>
              <Copyable value={`${ADB} reverse tcp:${port} tcp:${port}`} what="Command" />
              <p>Then open this address in Chrome on the phone. It shows no warning.</p>
              <Copyable value={`http://localhost:${port}${use}`} what="Address" />
            </Fold>
          </li>
          <li>
            <Fold title="Make sure it's really this computer">
              <p>The certificate that the phone shows in its warning should have this SHA-256 fingerprint:</p>
              <p className="fingerprint connect-fingerprint">{fingerprint}</p>
            </Fold>
          </li>
        </ul>
      </Card>
    </>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="more">
      <summary>
        {title}
        <Icon name="chevron" size={16} />
      </summary>
      {children}
    </details>
  );
}
