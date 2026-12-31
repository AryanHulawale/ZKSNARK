// The frame around every screen but the start page.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { leave } from "../account/account.ts";
import { Link } from "../router.tsx";
import { Icon } from "../shared/Icon.tsx";
import { onThisComputer, onThisNetwork, useKept, useServer } from "../shared/server.ts";
import { inThisBrowser, useTrouble } from "../shared/space.ts";
import { Note } from "../shared/ui.tsx";
import { Brand, PartsBar, SideNav } from "./SideNav.tsx";
import "./shell.css";

export function Shell({ path, onSearch, children }: { path: string; onSearch: () => void; children: ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [path]);
  return (
    <div className="shell">
      <a className="skip" href="#content">
        Skip to the content
      </a>
      <aside className="side">
        <SideNav path={path} onSearch={onSearch} />
      </aside>
      <header className="top">
        <button className="top-menu" aria-label="Menu" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          <Icon name="menu" size={22} />
        </button>
        <Brand />
        <button className="top-menu" aria-label="Go to a screen" onClick={onSearch}>
          <Icon name="search" size={21} />
        </button>
      </header>
      {drawer && (
        <Drawer onClose={() => setDrawer(false)}>
          <SideNav
            path={path}
            onSearch={() => {
              setDrawer(false);
              onSearch();
            }}
          />
        </Drawer>
      )}
      <div className="content" id="content" tabIndex={-1}>
        <ServerNotice path={path} />
        {children}
      </div>
      <PartsBar path={path} onMore={() => setDrawer(true)} />
    </div>
  );
}

function Drawer({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-label="Menu"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => event.target === dialog.current && onClose()}
    >
      <div className="drawer-in">
        <button className="drawer-close" aria-label="Close the menu" onClick={onClose}>
          <Icon name="close" />
        </button>
        {children}
      </div>
    </dialog>
  );
}

const NOTED = "queryguard-only-here";
const OF_AN_ORGANISATION = /^\/(?:admin|verifier|phone|site)$/;

// Without an account everything is in this browser. Said once, on the first screen of each app
// it matters for.
function OnlyHere({ path }: { path: string }) {
  const [noted, setNoted] = useState(() => localStorage.getItem(NOTED) !== null);
  const accounts = useKept() !== false;
  if (noted || !inThisBrowser() || !OF_AN_ORGANISATION.test(path)) return null;
  return (
    <div className="server-off">
      <Note
        actions={
          <>
            {accounts && (
              <Link className="button compact" to="/account">
                Create an account
              </Link>
            )}
            <button
              className={accounts ? "button quiet compact" : "button secondary compact"}
              onClick={() => {
                localStorage.setItem(NOTED, "1");
                setNoted(true);
              }}
            >
              Got it
            </button>
          </>
        }
      >
        <strong>What you make here stays in this browser.</strong>{" "}
        {accounts ? "With an account you can use it on any computer or phone, together with other people." : "It is still here the next time you open this page."}
      </Note>
    </div>
  );
}

const TROUBLE = {
  "signed-out": ["You aren't signed in any more.", "Sign in again to go on."],
  "no-organisation": ["This organisation isn't here any more.", "An admin deleted it, or the link was wrong."],
} as const;

// Shown on every screen when this browser can't go on in its organisation, or while the
// server can't be reached, with what to do about it.
function ServerNotice({ path }: { path: string }) {
  const { up } = useServer();
  const trouble = useTrouble();
  if (trouble && path !== "/account") {
    const [what, then] = TROUBLE[trouble];
    return (
      <div className="server-off">
        <Note
          tone="wait"
          alert
          actions={
            trouble === "signed-out" ? (
              <Link className="button compact" to="/account">
                Sign in
              </Link>
            ) : (
              <button className="button compact" onClick={leave}>
                Leave it
              </button>
            )
          }
        >
          <strong>{what}</strong> {then}
        </Note>
      </div>
    );
  }
  if (up !== false) return <OnlyHere path={path} />;
  const [here, nearby] = [onThisComputer(), onThisNetwork()];
  if (!here && path.startsWith("/phone")) return null; // which says it itself, and what it means for the recording
  return (
    <div className="server-off">
      <Note tone="wait" alert>
        <strong>{here || nearby ? "The QueryGuard server isn't running." : "The QueryGuard server can't be reached."}</strong>{" "}
        {here ? (
          <>
            In the queryguard folder, run <code>{location.port === "5173" ? "npm run dev" : "npm start"}</code>. This page carries on by itself once
            it's up.
          </>
        ) : nearby ? (
          "Check that the computer it runs on is awake and on the same network. This page carries on by itself once it's back."
        ) : (
          "Check this device's internet connection. This page carries on by itself once the server answers."
        )}
      </Note>
    </div>
  );
}
