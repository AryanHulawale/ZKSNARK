// Verifier accounts, and which of their keys the authorizer approves. An account lets a
// verifier sign in; only an approved key can ask. Accounts take effect at once; approvals
// wait for the next edition.

import { useId, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { idFrom, purposesFrom } from "#core/draft.ts";
import type { Credential } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";
import { Copyable } from "../shared/Copyable.tsx";
import { Confirm, Dialog } from "../shared/Dialog.tsx";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { day } from "../shared/format.ts";
import { describe, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { hosted, inThisBrowser } from "../shared/space.ts";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Badge, Card, Empty, Note, PageHead } from "../shared/ui.tsx";
import { adminApi } from "./authorizer.ts";
import { standsAs, type Stands } from "./standing.ts";

const APPROVE_DAYS = 180;

// Approvals run to the end of a day, by this computer's calendar.
const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (t: number) => {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const endOfDay = (date: string) => Math.floor(new Date(`${date}T23:59:59`).getTime() / 1000);

type Token = { name: string; token: string };
type Open = { what: "add" } | { what: "approve" | "renew" | "close"; account: AccountJson } | ({ what: "token" } & Token);

export function Verifiers(props: {
  keys: DeviceKeys;
  accounts: AccountJson[];
  credentials: Credential[];
  published: Credential[];
  purposes: readonly string[]; // to start a new verifier's with
  onChange: (verifiers: Credential[]) => void;
  onAccountsChanged: () => Promise<void>;
}) {
  const { keys, accounts, credentials, published, onChange, onAccountsChanged } = props;
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const now = serverNow();

  const approve = ({ verifierId, name, organisation, publicKey }: AccountJson, purposes: string[], expiresAt: number) =>
    onChange([...credentials.filter((c) => c.verifierId !== verifierId), { verifierId, name, organisation, purposes, publicKey: publicKey!, expiresAt }]);
  const stop = (verifierId: string) => onChange(credentials.filter((c) => c.verifierId !== verifierId));

  // Create an account, or replace its token. Either way the token is shown this once.
  async function forToken(name: string, url: string, body: object): Promise<void> {
    const reply = await adminApi<{ token?: string; message?: string }>(keys, "POST", url, body);
    if (!reply.body?.token) throw new Error(reply.body?.message ?? `The server answered with HTTP ${reply.status}.`);
    setOpen({ what: "token", name, token: reply.body.token });
    await onAccountsChanged();
  }

  // Close an account, and take its approval out of the next edition.
  async function closeAccount({ verifierId, name }: AccountJson): Promise<void> {
    const reply = await adminApi<{ message?: string }>(keys, "POST", `/api/admin/verifiers/${verifierId}/close`, {});
    if (reply.status !== 200) throw new Error(reply.body?.message ?? httpProblem(reply.status));
    if (credentials.some((c) => c.verifierId === verifierId)) stop(verifierId);
    await onAccountsChanged();
    close();
    say(`${name} is closed`);
  }

  return (
    <main className="page">
      <PageHead
        title="Verifiers"
        actions={
          <button className="button" onClick={() => setOpen({ what: "add" })}>
            <Icon name="plus" />
            Add a verifier
          </button>
        }
      >
        Who may ask phones, and what for. Each dashboard makes its own key and signs its questions with it; only a key you approve can ask.
      </PageHead>
      <Card flush>
        {accounts.length === 0 ? (
          <Empty icon="people" title="No verifiers yet">
            Add one, and give it the token you get. Once it has signed in, its key shows up here for you to approve.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table className="table verifiers stacks">
              <thead>
                <tr>
                  <th scope="col">Verifier</th>
                  <th scope="col">Its key</th>
                  <th scope="col">May ask</th>
                  <th scope="col">
                    <span className="visually-hidden">What you can do</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const c = credentials.find((v) => v.verifierId === a.verifierId);
                  const stands = standsAs(a, c, published.find((v) => v.verifierId === a.verifierId), now);
                  const asks = stands === "waiting" || stands === "new-key"; // for the admin to act
                  return (
                    <tr key={a.verifierId}>
                      <td>
                        <strong>{a.name}</strong>
                        {a.organisation !== a.name && <span className="sub">{a.organisation}</span>}
                      </td>
                      <td className="verifier-key">
                        {a.publicKey ? <Fingerprint of={a.publicKey} /> : <span className="quiet">Not signed in yet</span>}
                        {c && stands === "new-key" && (
                          <span className="sub">
                            You approved <Fingerprint of={c.publicKey} />
                          </span>
                        )}
                      </td>
                      <td>
                        <StandsBadge stands={stands} until={c?.expiresAt} />
                        {c && stands !== "new-key" && <span className="sub">For {c.purposes.join(", ")}</span>}
                      </td>
                      <td className="verifier-actions">
                        {(a.publicKey || c) && stands !== "stopping" && stands !== "closed" && (
                          <button className={asks ? "button compact" : "button secondary compact"} onClick={() => setOpen({ what: "approve", account: a })}>
                            {asks ? "Approve" : "Edit"}
                          </button>
                        )}
                        {stands === "stopping" && a.publicKey && a.closedAt === null && (
                          <button className="button secondary compact" onClick={() => onChange([...credentials, published.find((v) => v.verifierId === a.verifierId)!])}>
                            <Icon name="undo" size={16} />
                            Undo
                          </button>
                        )}
                        <button className="button quiet compact" onClick={() => setOpen({ what: "renew", account: a })}>
                          {a.closedAt === null ? "New token" : "Open again"}
                        </button>
                        {a.closedAt === null && (
                          <button className="button quiet compact" onClick={() => setOpen({ what: "close", account: a })}>
                            Close
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open?.what === "add" && <AddAccount accounts={accounts} onAdd={(body) => forToken(body.name, "/api/admin/verifiers", body)} onClose={close} />}
      {open?.what === "approve" && (
        <Approve
          account={open.account}
          earlier={credentials.find((c) => c.verifierId === open.account.verifierId)}
          usual={props.purposes}
          onApprove={(purposes, until) => {
            approve(open.account, purposes, until);
            close();
          }}
          onStop={() => {
            stop(open.account.verifierId);
            close();
          }}
          onClose={close}
        />
      )}
      {open?.what === "renew" && (
        <Sure
          title={open.account.closedAt === null ? `Give ${open.account.name} a new token?` : `Open ${open.account.name} again?`}
          yes="Make a new token"
          onYes={() => forToken(open.account.name, `/api/admin/verifiers/${open.account.verifierId}/token`, {})}
          onNo={close}
        >
          {open.account.closedAt === null ? "The one it has now stops working at once. Its key stays approved." : "It gets a new token to sign in with. Its key needs your approval again."}
        </Sure>
      )}
      {open?.what === "close" && (
        <Sure title={`Close ${open.account.name}?`} yes="Close the account" danger onYes={() => closeAccount(open.account)} onNo={close}>
          Nobody can sign in to it any more, from now on. What it asked, and the answers, are kept. Publish the rules afterwards, so that phones hear of it too.
        </Sure>
      )}
      {open?.what === "token" && <ShowToken name={open.name} token={open.token} onClose={close} />}
    </main>
  );
}

function StandsBadge({ stands, until }: { stands: Stands; until?: number }) {
  switch (stands) {
    case "closed":
      return <Badge>Closed</Badge>;
    case "no-key":
      return <Badge>No key yet</Badge>;
    case "waiting":
      return (
        <Badge tone="wait" icon="clock">
          Waiting for you
        </Badge>
      );
    case "new-key":
      return (
        <Badge tone="bad" icon="alert">
          Another key
        </Badge>
      );
    case "expired":
      return (
        <Badge tone="bad" icon="alert">
          Ran out on {day(until!)}
        </Badge>
      );
    case "stopping":
      return <Badge tone="info">Until you publish</Badge>;
    case "unpublished":
      return <Badge tone="info">Once you publish</Badge>;
    case "approved":
      return (
        <Badge tone="good" icon="check">
          Until {day(until!)}
        </Badge>
      );
  }
}

// Approve a key, or change what an approved one may ask for and until when.
function Approve(props: { account: AccountJson; earlier?: Credential; usual: readonly string[]; onApprove: (purposes: string[], until: number) => void; onStop: () => void; onClose: () => void }) {
  const { account, earlier, usual, onApprove, onStop, onClose } = props;
  const [purposes, setPurposes] = useState((earlier?.purposes ?? usual).join(", "));
  const [until, setUntil] = useState(dateValue(earlier?.expiresAt ?? serverNow() + APPROVE_DAYS * 86_400));
  const form = useId();
  const newKey = earlier?.publicKey !== account.publicKey;
  const listed = purposesFrom(purposes);

  function submit(event: FormEvent) {
    event.preventDefault();
    onApprove(listed, endOfDay(until));
  }

  return (
    <Dialog
      title={newKey ? `Approve ${account.name}` : account.name}
      onClose={onClose}
      foot={
        <>
          {earlier && (
            <button className="button quiet dialog-left" onClick={onStop}>
              Stop it asking
            </button>
          )}
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form={form} disabled={listed.length === 0 || !until}>
            {newKey ? "Approve this key" : "Save"}
          </button>
        </>
      }
    >
      {newKey && (
        <div className="read-out">
          <p>Have them read out the fingerprint on their screen. It must be this one:</p>
          <p className="read-out-key">
            <Fingerprint of={account.publicKey!} />
          </p>
          {earlier && (
            <p className="small">
              It isn't the key you approved before, <Fingerprint of={earlier.publicKey} />. That happens when they sign in from another browser, or
              when somebody else has their token.
            </p>
          )}
        </div>
      )}
      <form id={form} onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${form}-for`}>What it may ask for</label>
          <input id={`${form}-for`} type="text" value={purposes} onChange={(e) => setPurposes(e.target.value)} />
          <p className="quiet small">With commas between. Every question names one, and the phone's owner sees it.</p>
        </div>
        <div className="field">
          <label htmlFor={`${form}-until`}>Until the end of</label>
          <input id={`${form}-until`} type="date" min={dateValue(serverNow())} value={until} onChange={(e) => setUntil(e.target.value)} />
        </div>
      </form>
    </Dialog>
  );
}

function AddAccount(props: {
  accounts: AccountJson[];
  onAdd: (body: { verifierId: string; name: string; organisation: string }) => Promise<void>;
  onClose: () => void;
}) {
  const { accounts, onAdd, onClose } = props;
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const verifierId = idFrom(name, accounts.map((a) => a.verifierId), "verifier");
      await onAdd({ verifierId, name: name.trim(), organisation: organisation.trim() || name.trim() });
    } catch (e) {
      setError(describe(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add a verifier"
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form={form} disabled={!name.trim() || busy}>
            {busy && <span className="spinner" />}
            Add it
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${form}-name`}>Name</label>
          <input id={`${form}-name`} type="text" maxLength={80} autoFocus placeholder="Attendance desk" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${form}-organisation`}>Organisation</label>
          <input id={`${form}-organisation`} type="text" maxLength={80} list={`${form}-known`} value={organisation} onChange={(e) => setOrganisation(e.target.value)} />
          <datalist id={`${form}-known`}>
            {[...new Set(accounts.map((a) => a.organisation))].map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
          <p className="quiet small">Verifiers of one organisation share its limits, so give them the same one. Left empty, it is on its own.</p>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// A yes or a no, and then a request that can fail.
function Sure(props: { title: string; yes: string; danger?: boolean; onYes: () => Promise<void>; onNo: () => void; children: string }) {
  const { title, yes: label, danger, onYes, onNo, children } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function yes() {
    setBusy(true);
    setError(null);
    try {
      await onYes();
    } catch (e) {
      setError(describe(e));
      setBusy(false);
    }
  }

  return (
    <Confirm title={title} yes={label} danger={danger} busy={busy} onYes={() => void yes()} onNo={onNo}>
      <p>{children}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Confirm>
  );
}

function ShowToken({ name, token, onClose }: Token & { onClose: () => void }) {
  return (
    <Dialog
      title={`The token for ${name}`}
      onClose={onClose}
      foot={
        <button className="button" onClick={onClose}>
          Done
        </button>
      }
    >
      <Note tone="wait">It is shown only this once.</Note>
      <Copyable value={token} what="Token" />
      <ol className="token-steps">
        {inThisBrowser() ? (
          <>
            <li>Copy it, and open <strong>Verifier</strong> in this same browser.</li>
            <li>Sign in with it.</li>
            <li>Come back here, and approve the key that shows up.</li>
          </>
        ) : (
          <>
            <li>Give it to them, and to nobody else.</li>
            <li>
              They open <strong>Verifier</strong> {hosted ? "by the link under Use a real phone" : "on their computer"} and sign in with it.
            </li>
            <li>Their key shows up here, for you to approve.</li>
          </>
        )}
      </ol>
      {hosted && (
        <Note tone="info">
          {inThisBrowser()
            ? "It works only in this browser. To have somebody ask from another device, create an account, and add them under Users."
            : "Easier: add them under Users, and they sign in with a username on any device."}
        </Note>
      )}
    </Dialog>
  );
}
