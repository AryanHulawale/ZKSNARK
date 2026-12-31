// The public website's accounts: signing in, making an organisation, and what somebody who is
// signed in can change about their own account.

import { useState } from "react";
import type { Me } from "#core/account.ts";
import { nameProblem, passwordProblem, SHORTEST_PASSWORD } from "#core/account.ts";
import { Link } from "../router.tsx";
import { Dialog } from "../shared/Dialog.tsx";
import { Icon } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { useKept, useServer } from "../shared/server.ts";
import { inThisBrowser } from "../shared/space.ts";
import { say } from "../shared/toast.tsx";
import { Card, Gate, Loading, Note, PageHead } from "../shared/ui.tsx";
import { changePassword, deleteOrganisation, leave, signOut, signUp, useMe } from "./account.ts";
import { AS_TYPED, Field, Problem, SignInForm, useWork } from "./SignIn.tsx";

export function AccountScreen() {
  const me = useMe();
  const { up } = useServer();
  if (me === undefined && up !== false) return <Loading>Looking for your account…</Loading>;
  return me ? <Mine me={me} /> : <ComeIn />;
}

const WAYS = [
  ["in", "Sign in"],
  ["up", "New account"],
] as const;

function ComeIn() {
  const kept = useKept();
  const [way, setWay] = useState<"in" | "up">("in");
  const joined = !inThisBrowser();
  return (
    <Gate
      title={way === "in" ? "Sign in" : "Create an account"}
      foot={
        joined ? (
          <>
            This browser is in an organisation by its link, without signing in.{" "}
            <button className="text-button" onClick={leave}>
              Leave it
            </button>
          </>
        ) : (
          <>
            You don't need an account to look around: <Link to="/demo">try the demo</Link>, or <Link to="/admin">set up zones</Link> in this browser only.
          </>
        )
      }
    >
      <Segmented label="Sign in, or create an account" name="way" value={way} options={WAYS} full onChange={setWay} />
      {kept === false ? (
        <Note tone="wait">
          <strong>Accounts aren't open yet.</strong> This website has no database connected. Everything else works in this browser without one.
        </Note>
      ) : way === "in" ? (
        <SignInForm />
      ) : (
        <SignUpForm />
      )}
    </Gate>
  );
}

function SignUpForm() {
  const [organisation, setOrganisation] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const { busy, problem, run } = useWork();
  const wrong = () => nameProblem(name) ?? passwordProblem(password, name) ?? (password === again ? undefined : "The two passwords aren't the same.");
  return (
    <form
      onSubmit={run(async () => {
        const reason = wrong();
        if (reason) throw new Error(reason);
        await signUp({ name, password, organisation });
      })}
    >
      <Field label="Organisation" name="organization" autoComplete="organization" maxLength={80} value={organisation} onChange={(e) => setOrganisation(e.target.value)} />
      <Field label="Username" name="username" autoComplete="username" {...AS_TYPED} value={name} onChange={(e) => setName(e.target.value)} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        about={`${SHORTEST_PASSWORD} characters or more. Nobody can look it up for you, so add a second admin afterwards who can give you a new one.`}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <Field label="Password again" name="password-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      <Problem text={problem} />
      <button className="button wide" type="submit" disabled={busy || !organisation.trim() || !name.trim() || !password || !again}>
        {busy && <span className="spinner" />}
        {busy ? "Creating it…" : "Create the account"}
      </button>
    </form>
  );
}

function Mine({ me }: { me: Me }) {
  const [open, setOpen] = useState<"password" | "delete" | null>(null);
  const { busy, run } = useWork();
  const close = () => setOpen(null);
  const admin = me.role === "admin";
  return (
    <main className="page narrow">
      <PageHead
        title="Your account"
        actions={
          <button className="button secondary" disabled={busy} onClick={run(signOut)}>
            <Icon name="leave" />
            Sign out
          </button>
        }
      >
        Sign in with the same username and password on any computer or phone.
      </PageHead>
      <div className="stack">
        <Card
          title={me.organisation}
          foot={
            <>
              <Link className="button" to={admin ? "/admin" : "/verifier"}>
                {admin ? "Open the admin console" : "Open the dashboard"}
              </Link>
              <button className="button secondary" onClick={() => setOpen("password")}>
                Change your password
              </button>
            </>
          }
        >
          <dl className="facts">
            <div>
              <dt>Username</dt>
              <dd>{me.name}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{admin ? "Admin: decides on zones, limits and users" : "Verifier: asks phones and reads the answers"}</dd>
            </div>
          </dl>
        </Card>
        {admin && (
          <>
            <Card title="Other people" about="Give each person a username of their own. A second admin can also give you a new password if you forget yours.">
              <div className="actions">
                <Link className="button secondary" to="/admin/users">
                  <Icon name="people" />
                  Users
                </Link>
                <Link className="button secondary" to="/connect">
                  <Icon name="qr" />
                  Add a phone
                </Link>
              </div>
            </Card>
            <Card title="Delete the organisation" about="Its zones, phones, answers and users go for good.">
              <button className="button danger" onClick={() => setOpen("delete")}>
                Delete {me.organisation}
              </button>
            </Card>
          </>
        )}
      </div>
      {open === "password" && <PasswordDialog me={me} onClose={close} />}
      {open === "delete" && <DeleteDialog me={me} onClose={close} />}
    </main>
  );
}

function PasswordDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const [before, setBefore] = useState("");
  const [password, setPassword] = useState("");
  const { busy, problem, run } = useWork();
  return (
    <Dialog
      title="Change your password"
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" form="password" disabled={busy || !before || !password}>
            {busy && <span className="spinner" />}
            Change it
          </button>
        </>
      }
    >
      <form
        id="password"
        onSubmit={run(async () => {
          await changePassword(before, password);
          say("Password changed. Other browsers are signed out");
          onClose();
        })}
      >
        <input type="text" name="username" autoComplete="username" value={me.name} readOnly hidden />
        <Field label="The password you have now" type="password" autoComplete="current-password" value={before} onChange={(e) => setBefore(e.target.value)} />
        <Field label="New password" type="password" autoComplete="new-password" about={`${SHORTEST_PASSWORD} characters or more.`} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Problem text={problem} />
      </form>
    </Dialog>
  );
}

function DeleteDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const { busy, problem, run } = useWork();
  return (
    <Dialog
      title={`Delete ${me.organisation}?`}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button danger" type="submit" form="delete" disabled={busy || !password}>
            {busy && <span className="spinner" />}
            Delete it for good
          </button>
        </>
      }
    >
      <form id="delete" onSubmit={run(() => deleteOrganisation(password))}>
        <p>Every zone, phone, answer and user of it is deleted. Nobody can bring them back.</p>
        <Field label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Problem text={problem} />
      </form>
    </Dialog>
  );
}
