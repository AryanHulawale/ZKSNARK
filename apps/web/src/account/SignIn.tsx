// The form that signs somebody in, wherever a screen needs them to be.

import { useId, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { Link } from "../router.tsx";
import { describe } from "../shared/http.ts";
import { Gate } from "../shared/ui.tsx";
import { signIn } from "./account.ts";

export function Field({ label, about, ...input }: { label: string; about?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" required {...input} />
      {about && <p className="quiet small">{about}</p>}
    </div>
  );
}

// For a username: a phone's keyboard mustn't correct it or begin it with a capital.
export const AS_TYPED = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, maxLength: 64 } as const;

// Runs what a form does, and says so while it does, and what went wrong if it did.
export function useWork(): { busy: boolean; problem: string | null; run: (work: () => Promise<void>) => (event?: FormEvent) => void } {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (work: () => Promise<void>) => (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    work()
      .catch((error: unknown) => setProblem(describe(error)))
      .finally(() => setBusy(false));
  };
  return { busy, problem, run };
}

export const Problem = ({ text }: { text: string | null }) =>
  text && (
    <p className="error" role="alert">
      {text}
    </p>
  );

export function SignInForm() {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const { busy, problem, run } = useWork();
  return (
    <form onSubmit={run(() => signIn(name, password))}>
      <Field label="Username" name="username" autoComplete="username" {...AS_TYPED} value={name} onChange={(e) => setName(e.target.value)} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Problem text={problem} />
      <button className="button wide" type="submit" disabled={busy || !name.trim() || !password}>
        {busy && <span className="spinner" />}
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

export function SignIn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Gate
      title={title}
      foot={
        <>
          Forgot your password? Another admin can give you a new one. <Link to="/account">About this account</Link>
        </>
      }
    >
      <p>{children}</p>
      <SignInForm />
    </Gate>
  );
}
