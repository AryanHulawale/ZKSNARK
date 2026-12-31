// Who can sign in to an organisation on the public website, and as what: another admin, or
// somebody at a verifier's dashboard. Adding a verifier's user also makes the verifier and its
// key, and approves it, so that all they need is a username and a password.

import { useCallback, useEffect, useId, useState } from "react";
import { nameProblem, passwordProblem, SHORTEST_PASSWORD, type Role, type UserJson, type Vault } from "#core/account.ts";
import type { DeviceKeys } from "#core/device.ts";
import { idFrom } from "#core/draft.ts";
import type { Credential } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";
import { adminVault, fetchUsers, giveAccount, isFree, removeUser, useMe, verifierVault } from "../account/account.ts";
import { AS_TYPED, Field, Problem, useWork } from "../account/SignIn.tsx";
import { Link } from "../router.tsx";
import { Dialog } from "../shared/Dialog.tsx";
import { day } from "../shared/format.ts";
import { describe, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { inThisBrowser } from "../shared/space.ts";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Badge, Card, Empty, Note, PageHead } from "../shared/ui.tsx";
import { adminApi } from "./authorizer.ts";

const APPROVED_SECONDS = 180 * 86_400;

type Props = {
  keys: DeviceKeys;
  accounts: AccountJson[];
  credentials: Credential[];
  purposes: readonly string[];
  onChange: (verifiers: Credential[]) => void;
  onAccountsChanged: () => Promise<void>;
};
type Open = { what: "add" } | { what: "reset" | "remove"; user: UserJson };

export function Users(props: Props) {
  if (inThisBrowser()) return <NeedsAccount />;
  return <List {...props} />;
}

const NeedsAccount = () => (
  <main className="page">
    <PageHead title="Users">Several people, each with a username and password, on any computer.</PageHead>
    <Card flush>
      <Empty
        icon="people"
        title="Users need an account"
        actions={
          <Link className="button" to="/account">
            Create an account
          </Link>
        }
      >
        So far this console is only in this browser. Create an account, and your zones and limits move into it. Then you can sign in anywhere, and add other people.
      </Empty>
    </Card>
  </main>
);

function List(props: Props) {
  const { accounts } = props;
  const me = useMe();
  const [users, setUsers] = useState<UserJson[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const load = useCallback(
    () =>
      fetchUsers().then(
        (now) => {
          setUsers(now);
          setProblem(null);
        },
        (error: unknown) => setProblem(describe(error)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const done = async (text: string) => {
    close();
    say(text);
    await Promise.all([load(), props.onAccountsChanged()]);
  };

  return (
    <main className="page">
      <PageHead
        title="Users"
        actions={
          <button className="button" onClick={() => setOpen({ what: "add" })} disabled={!users}>
            <Icon name="plus" />
            Add a user
          </button>
        }
      >
        Who can sign in to {me?.organisation ?? "this organisation"}, on any computer or phone.
      </PageHead>
      {problem && (
        <Note tone="bad" alert>
          {problem}
        </Note>
      )}
      <Card flush>
        <div className="table-scroll">
          <table className="table users stacks">
            <thead>
              <tr>
                <th scope="col">Username</th>
                <th scope="col">Signs in as</th>
                <th scope="col">Since</th>
                <th scope="col">
                  <span className="visually-hidden">What you can do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(users ?? []).map((user) => (
                <tr key={user.name}>
                  <td>
                    <strong>{user.name}</strong>
                    {user.name === me?.name && <span className="sub">You</span>}
                  </td>
                  <td>
                    {user.role === "admin" ? <Badge tone="info">Admin</Badge> : <Badge>Verifier</Badge>}
                    {user.verifierId && <span className="sub">{accounts.find((a) => a.verifierId === user.verifierId)?.name ?? user.verifierId}</span>}
                  </td>
                  <td className="only-wide">{day(user.createdAt)}</td>
                  <td className="verifier-actions">
                    {user.name === me?.name ? (
                      <Link className="button secondary compact" to="/account">
                        Your account
                      </Link>
                    ) : (
                      <>
                        <button className="button secondary compact" onClick={() => setOpen({ what: "reset", user })}>
                          New password
                        </button>
                        <button className="button secondary compact" onClick={() => setOpen({ what: "remove", user })}>
                          Remove
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {open?.what === "add" && <Add {...props} users={users ?? []} onDone={done} onClose={close} />}
      {open?.what === "reset" && <Reset {...props} user={open.user} onDone={done} onClose={close} />}
      {open?.what === "remove" && <Remove {...props} user={open.user} onDone={done} onClose={close} />}
    </main>
  );
}

// ---------------- what a verifier's user takes ----------------

// A token and a key for a verifier's account, with the key approved in the draft.
async function openVerifier(props: Props, { verifierId, name, organisation, isNew }: { verifierId: string; name: string; organisation: string; isNew: boolean }): Promise<{ vault: Vault; approve: () => void }> {
  const [url, about] = isNew ? ["/api/admin/verifiers", { verifierId, name, organisation }] : [`/api/admin/verifiers/${verifierId}/token`, {}];
  const { status, body } = await adminApi<{ token?: string; message?: string }>(props.keys, "POST", url, about);
  if (!body?.token) throw new Error(body?.message ?? httpProblem(status));
  const { vault, publicKey } = await verifierVault(verifierId, body.token);
  const before = props.credentials.find((c) => c.verifierId === verifierId);
  const next: Credential = { verifierId, name, organisation, purposes: before?.purposes ?? [...props.purposes], publicKey, expiresAt: Math.max(before?.expiresAt ?? 0, serverNow() + APPROVED_SECONDS) };
  return { vault, approve: () => props.onChange([...props.credentials.filter((c) => c.verifierId !== verifierId), next]) };
}

// ---------------- the dialogs ----------------

type DialogProps = Props & { onDone: (text: string) => Promise<void>; onClose: () => void };

const ROLES = [
  ["verifier", "Verifier"],
  ["admin", "Admin"],
] as const;
const NEW = "";

function Add(props: DialogProps & { users: UserJson[] }) {
  const { accounts, users, onDone, onClose } = props;
  const me = useMe();
  const [role, setRole] = useState<Role>("verifier");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [own, setOwn] = useState("");
  const [verifier, setVerifier] = useState(NEW);
  const [desk, setDesk] = useState("");
  const { busy, problem, run } = useWork();
  const form = useId();
  const without = accounts.filter((a) => a.closedAt === null && !users.some((u) => u.verifierId === a.verifierId));

  async function add() {
    const wrong = nameProblem(name) ?? passwordProblem(password, name);
    if (wrong) throw new Error(wrong);
    if (!(await isFree(name))) throw new Error("Somebody has that username already. Take another one.");
    if (role === "admin") {
      await giveAccount("add", name, password, await adminVault(own));
      return onDone(`${name.trim()} can sign in as an admin`);
    }
    const old = accounts.find((a) => a.verifierId === verifier);
    const about = old ?? { verifierId: idFrom(desk, accounts.map((a) => a.verifierId), "verifier"), name: desk.trim(), organisation: me?.organisation ?? desk.trim() };
    const { vault, approve } = await openVerifier(props, { ...about, isNew: !old });
    await giveAccount("add", name, password, vault);
    approve();
    return onDone(`${name.trim()} can sign in. Publish the rules, and they can ask`);
  }

  return (
    <Dialog
      title="Add a user"
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form={form} disabled={busy || !name.trim() || !password || (role === "admin" ? !own : verifier === NEW && !desk.trim())}>
            {busy && <span className="spinner" />}
            Add them
          </button>
        </>
      }
    >
      <form id={form} onSubmit={run(add)}>
        <Segmented label="What they do" name="role" value={role} options={ROLES} full onChange={setRole} />
        <p className="quiet small">{role === "admin" ? "Decides on zones, limits, verifiers and users, as you do." : "Asks phones and reads the answers. Can't change any rules."}</p>
        {role === "verifier" && (
          <>
            {without.length > 0 && (
              <div className="field">
                <label htmlFor={`${form}-verifier`}>Dashboard</label>
                <select id={`${form}-verifier`} value={verifier} onChange={(e) => setVerifier(e.target.value)}>
                  <option value={NEW}>A new one</option>
                  {without.map((a) => (
                    <option key={a.verifierId} value={a.verifierId}>
                      {a.name}
                    </option>
                  ))}
                </select>
                {verifier !== NEW && <p className="quiet small">Its old token stops working. From now on it is opened with this username.</p>}
              </div>
            )}
            {verifier === NEW && (
              <Field label="Name of the dashboard" placeholder="Attendance desk" maxLength={80} about="The owner of a phone sees this name with every question." value={desk} onChange={(e) => setDesk(e.target.value)} />
            )}
          </>
        )}
        <Field label="Username" autoComplete="off" {...AS_TYPED} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Password for them" type="text" autoComplete="off" {...AS_TYPED} maxLength={200} about={`${SHORTEST_PASSWORD} characters or more. Give it to them yourself. They can change it once they are in.`} value={password} onChange={(e) => setPassword(e.target.value)} />
        {role === "admin" && <Field label="Your own password" type="password" autoComplete="current-password" about="It opens the key that signs the rules, which they get too." value={own} onChange={(e) => setOwn(e.target.value)} />}
        <Problem text={problem} />
      </form>
    </Dialog>
  );
}

function Reset(props: DialogProps & { user: UserJson }) {
  const { user, accounts, onDone, onClose } = props;
  const [password, setPassword] = useState("");
  const [own, setOwn] = useState("");
  const { busy, problem, run } = useWork();
  const form = useId();
  const admin = user.role === "admin";

  async function reset() {
    const wrong = passwordProblem(password, user.name);
    if (wrong) throw new Error(wrong);
    if (admin) {
      await giveAccount("reset", user.name, password, await adminVault(own));
      return onDone(`${user.name} has a new password`);
    }
    const account = accounts.find((a) => a.verifierId === user.verifierId);
    if (!account) throw new Error("Its dashboard isn't here any more. Remove the user, and add them again.");
    const { vault, approve } = await openVerifier(props, { ...account, isNew: false });
    await giveAccount("reset", user.name, password, vault);
    approve();
    return onDone(`${user.name} has a new password. Publish the rules, and they can ask again`);
  }

  return (
    <Dialog
      title={`A new password for ${user.name}`}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form={form} disabled={busy || !password || (admin && !own)}>
            {busy && <span className="spinner" />}
            Set it
          </button>
        </>
      }
    >
      <form id={form} onSubmit={run(reset)}>
        <p>They are signed out everywhere.{!admin && " They also get a new key to ask with, which takes effect when you publish the rules."}</p>
        <Field label="New password" type="text" autoComplete="off" {...AS_TYPED} maxLength={200} about={`${SHORTEST_PASSWORD} characters or more. Give it to them yourself.`} value={password} onChange={(e) => setPassword(e.target.value)} />
        {admin && <Field label="Your own password" type="password" autoComplete="current-password" value={own} onChange={(e) => setOwn(e.target.value)} />}
        <Problem text={problem} />
      </form>
    </Dialog>
  );
}

function Remove(props: DialogProps & { user: UserJson }) {
  const { user, keys, credentials, onChange, onDone, onClose } = props;
  const { busy, problem, run } = useWork();
  const { verifierId } = user;

  async function remove() {
    if (verifierId) {
      const { status, body } = await adminApi<{ message?: string }>(keys, "POST", `/api/admin/verifiers/${verifierId}/close`, {});
      if (status !== 200) throw new Error(body?.message ?? httpProblem(status));
    }
    await removeUser(user.name);
    if (verifierId && credentials.some((c) => c.verifierId === verifierId)) onChange(credentials.filter((c) => c.verifierId !== verifierId));
    await onDone(`${user.name} can't sign in any more`);
  }

  return (
    <Dialog
      title={`Remove ${user.name}?`}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button danger" onClick={run(remove)} disabled={busy}>
            {busy && <span className="spinner" />}
            Remove them
          </button>
        </>
      }
    >
      <p>
        They are signed out at once, everywhere, and can't come back.
        {verifierId ? " Their dashboard is closed too. What it asked, and the answers, are kept." : " The rules stay as they are."}
      </p>
      <Problem text={problem} />
    </Dialog>
  );
}
