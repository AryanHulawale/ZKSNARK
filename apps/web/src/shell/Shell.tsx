// The frame around every screen but the start page.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon.tsx";
import { onThisComputer, onThisNetwork, useKept, useServer } from "../shared/server.ts";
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

// Shown on every screen while the server can't be reached, with what to do about it.
function ServerNotice({ path }: { path: string }) {
  const { up } = useServer();
  const kept = useKept();
  if (up !== false) {
    if (kept !== false) return null;
    return (
      <div className="server-off">
        <Note>
          <strong>This is a trial site.</strong> It has no storage connected, so your zones, phones and answers can be cleared at any time.
        </Note>
      </div>
    );
  }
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
