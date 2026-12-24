// The whole web app: one page, a frame, and a screen for each part of QueryGuard.

import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Home } from "./home/Home.tsx";
import { Link, usePath } from "./router.tsx";
import { Toasts } from "./shared/toast.tsx";
import { useServer } from "./shared/server.ts";
import { Empty, Loading } from "./shared/ui.tsx";
import { GoTo } from "./shell/GoTo.tsx";
import { NotLoaded, screenAt } from "./shell/screens.ts";
import { Shell } from "./shell/Shell.tsx";

export function App() {
  const path = usePath();
  const [searching, setSearching] = useState(false);
  const current = screenAt(path);
  const part = current?.parts?.find((p) => p.to === path && p.to !== current.to);
  const title = path === "/" ? "QueryGuard" : [part?.name, current?.name ?? "Not found", "QueryGuard"].filter(Boolean).join(" | ");
  useEffect(() => void (document.title = title), [title]);
  useFocusOnNewScreen(path);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setSearching((s) => !s);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      {path === "/" ? (
        <Safely>
          <Home />
        </Safely>
      ) : (
        <Shell path={path} onSearch={() => setSearching(true)}>
          <Safely key={current?.to ?? path}>
            <Suspense fallback={<Loading>Opening…</Loading>}>{current ? <current.View /> : <NoSuchScreen />}</Suspense>
          </Safely>
        </Shell>
      )}
      {searching && <GoTo onClose={() => setSearching(false)} />}
      <Toasts />
    </>
  );
}

// After a link was followed, the keyboard and a screen reader go on from the new screen, not
// from where the link was.
function useFocusOnNewScreen(path: string) {
  const last = useRef(path);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    document.getElementById("content")?.focus({ preventScroll: true });
  }, [path]);
}

function NoSuchScreen() {
  return (
    <main className="page narrow">
      <div className="card">
        <Empty
          icon="search"
          title="There's no such screen"
          actions={
            <Link className="button" to="/">
              Go to the start page
            </Link>
          }
        >
          The address may be mistyped, or from an older version.
        </Empty>
      </div>
    </main>
  );
}

// A screen that crashes, or whose code can't be loaded, says so instead of going blank.
class Safely extends Component<{ children: ReactNode }, { problem: { error: unknown } | null }> {
  state: { problem: { error: unknown } | null } = { problem: null };

  static getDerivedStateFromError(error: unknown) {
    return { problem: { error } };
  }

  render() {
    if (!this.state.problem) return this.props.children;
    const { error } = this.state.problem;
    if (error instanceof NotLoaded) return <Missing />;
    return <Stopped title="This screen stopped working">{error instanceof Error ? error.message : String(error)}</Stopped>;
  }
}

// The screen's code comes from the server, so it waits for the server to be back.
function Missing() {
  const { up, back } = useServer();
  const first = useRef(back);
  useEffect(() => {
    if (back > first.current) location.reload();
  }, [back]);
  return (
    <Stopped title="This screen isn't here yet">
      {up === false ? "It comes from the server, which isn't running. It opens by itself once the server is back." : "QueryGuard may have been updated since you opened this page."}
    </Stopped>
  );
}

function Stopped({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="page narrow">
      <div className="card">
        <Empty
          icon="alert"
          title={title}
          actions={
            <button className="button" onClick={() => location.reload()}>
              Load it again
            </button>
          }
        >
          {children}
        </Empty>
      </div>
    </main>
  );
}
