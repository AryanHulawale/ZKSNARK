// The account's webhook: where the server sends a message when an answer is in. And how to
// ask or read from a program instead of here.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { HookJson, HookSetJson, HookView } from "#core/wire.ts";
import { Copyable } from "../shared/Copyable.tsx";
import { Confirm, Dialog } from "../shared/Dialog.tsx";
import { dayClock, hookResultText, plural, reasonText, sentence } from "../shared/format.ts";
import { api, describe, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { LinkGrid } from "../shared/LinkGrid.tsx";
import { hosted } from "../shared/space.ts";
import { say, warn } from "../shared/toast.tsx";
import { Badge, Card, Note } from "../shared/ui.tsx";
import { Link } from "../router.tsx";
import { auth } from "./session.ts";

const HOOK = "/api/hook";
const LOOK_EVERY = 3000;

const PROGRAMS = [
  { to: "/developers", icon: "code", name: "Ask from a program", what: "With an account of its own, and one file to download." },
  { to: "/developers/schedule", icon: "clock", name: "Ask at fixed times", what: "A command for your computer's own scheduler." },
  { to: "/developers/api", icon: "list", name: "Use the API", what: "Every address, for a program in any language." },
] as const;

type Open = { what: "change" | "remove" } | { what: "secret"; secret: string };

export function Connect({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  return (
    <>
      {hosted ? (
        <Note tone="wait">
          <strong>The public website sends no messages.</strong> Nothing runs here while no page is open. A server of your own does, and has a form for the address in this place.
        </Note>
      ) : (
        <Webhook token={token} onSignOut={onSignOut} />
      )}
      <Card title="Programs of your own" about="What this dashboard does, a program can do too.">
        <LinkGrid links={PROGRAMS} />
      </Card>
    </>
  );
}

function Webhook({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [hook, setHook] = useState<HookView | null | undefined>(undefined); // until the server has said
  const [open, setOpen] = useState<Open | null>(null);
  const [trying, setTrying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => setOpen(null);

  const ask = useCallback(
    async <T,>(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: object) => {
      const reply = await api<T>(method, path, { headers: auth(token), body });
      if (reply.status === 401) onSignOut();
      return reply;
    },
    [token, onSignOut],
  );
  const load = useCallback(async () => {
    try {
      const { status, body } = await ask<HookJson>("GET", HOOK);
      if (status !== 200) throw new Error(httpProblem(status));
      setHook(body.hook);
      setProblem(null);
    } catch (error) {
      setProblem(describe(error));
    }
  }, [ask]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), LOOK_EVERY);
    return () => clearInterval(timer);
  }, [load]);

  // Throws what is wrong with the address, to be read next to it.
  async function set(url: string): Promise<void> {
    const { status, body } = await ask<HookSetJson>("PUT", HOOK, { url });
    if (status === 200 && body.ok) {
      setHook(body.hook);
      return setOpen({ what: "secret", secret: body.secret });
    }
    throw new Error(!body.ok && body.reason ? `That address won't do: ${reasonText(body.reason)}.` : httpProblem(status));
  }

  async function test() {
    setTrying(true);
    try {
      const { status, body } = await ask<{ result: string }>("POST", `${HOOK}/test`);
      if (status !== 200) throw new Error(httpProblem(status));
      (/^2/.test(body.result) ? say : warn)(`Test message: ${hookResultText(body.result)}`);
      await load();
    } catch (error) {
      warn(describe(error));
    } finally {
      setTrying(false);
    }
  }

  async function remove() {
    try {
      const { status } = await ask("DELETE", HOOK);
      if (status !== 200) throw new Error(httpProblem(status));
      setHook(null);
      say("The server sends no more messages");
    } catch (error) {
      warn(describe(error));
    }
    close();
  }

  const about = "The server sends a short message to an address of yours when an answer is in, or when a headcount closes.";
  return (
    <>
      {problem && (
        <Note tone="bad" alert>
          {problem}
        </Note>
      )}
      {hook === null && (
        <Card title="Tell another system" about={about}>
          <AddressForm yes="Send messages here" onSet={set} />
        </Card>
      )}
      {hook && (
        <Card
          title="Tell another system"
          about={about}
          actions={<HookBadge hook={hook} />}
          foot={
            <>
              <button className="button secondary" onClick={() => void test()} disabled={trying}>
                {trying ? <span className="spinner" /> : <Icon name="bell" />}
                Send a test message
              </button>
              <button className="button quiet" onClick={() => setOpen({ what: "change" })}>
                Change the address
              </button>
              <button className="text-button danger" onClick={() => setOpen({ what: "remove" })}>
                Remove
              </button>
            </>
          }
        >
          <dl className="facts">
            <div>
              <dt>Address</dt>
              <dd>
                <code>{hook.url}</code>
              </dd>
            </div>
            <div>
              <dt>Last message</dt>
              <dd>{hook.lastAt ? `${sentence(dayClock(hook.lastAt))} ${hookResultText(hook.lastResult ?? "")}` : "None yet."}</dd>
            </div>
            {hook.waiting > 0 && (
              <div>
                <dt>Waiting</dt>
                <dd>{hook.stoppedAt ? `${plural(hook.waiting, "message")}, until a test message gets through.` : `${plural(hook.waiting, "message")}, to be sent again.`}</dd>
              </div>
            )}
            {(hook.stoppedAt ?? hook.failingSince) !== null && (
              <div>
                <dt>{hook.stoppedAt ? "Stopped" : "Failing"}</dt>
                <dd>{hook.stoppedAt ? `${dayClock(hook.stoppedAt)}. Send a test message once your system is back.` : `Since ${dayClock(hook.failingSince!)}. The server keeps trying, for up to five days.`}</dd>
              </div>
            )}
          </dl>
          <p className="quiet small hook-about">
            A message says which question ended and how, and never which phone. <Link to="/developers/webhooks">How to read one, and check who sent it</Link>
          </p>
        </Card>
      )}

      {open?.what === "change" && (
        <Dialog title="Change the address" onClose={close}>
          <p className="dialog-lead">The new address gets a secret of its own, and the old secret is no good any more.</p>
          <AddressForm yes="Change it" start={hook?.url} onSet={set} />
        </Dialog>
      )}
      {open?.what === "secret" && (
        <Dialog
          title="The secret for your system"
          onClose={close}
          foot={
            <button className="button" onClick={close}>
              I've saved it
            </button>
          }
        >
          <p>Every message is signed with it, so that your system can tell this server from anybody else. It is shown only now.</p>
          <Copyable value={open.secret} what="Secret" />
          <p className="quiet small">
            Lost it? Set the address again to get a new one.
          </p>
        </Dialog>
      )}
      {open?.what === "remove" && (
        <Confirm title="Send no more messages?" yes="Remove" danger onYes={() => void remove()} onNo={close}>
          <p>Your system isn't told about answers any more. The messages still waiting are dropped.</p>
        </Confirm>
      )}
    </>
  );
}

function HookBadge({ hook: { stoppedAt, failingSince, lastAt } }: { hook: HookView }) {
  if (stoppedAt) return <Badge tone="bad">Stopped</Badge>;
  if (failingSince) return <Badge tone="wait">Not getting through</Badge>;
  return lastAt ? <Badge tone="good">Working</Badge> : <Badge>Not tried yet</Badge>;
}

function AddressForm({ yes, start = "", onSet }: { yes: string; start?: string; onSet: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState(start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await onSet(url.trim());
    } catch (error) {
      setProblem(describe(error));
      setBusy(false);
    }
  }

  return (
    <form className="hook-form" onSubmit={(event) => void submit(event)}>
      <div className="field">
        <label htmlFor="hook-url">Address of your system</label>
        <input id="hook-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
        <p className="quiet small">It has to begin with https:// and be reachable from the internet, unless whoever runs this server has allowed one on its own network.</p>
      </div>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <button className="button" type="submit" disabled={busy || !url.trim()}>
        {busy && <span className="spinner" />}
        {yes}
      </button>
    </form>
  );
}
