// The frame's list of screens: down the side of a wide window, in a drawer on a narrow one.

import { useMe } from "../account/account.ts";
import { Link } from "../router.tsx";
import { Icon } from "../shared/Icon.tsx";
import { useDemoOn, useRecording } from "../shared/recording.ts";
import { Seal } from "../shared/Seal.tsx";
import { useServer } from "../shared/server.ts";
import { hosted, inThisBrowser } from "../shared/space.ts";
import { useParts } from "./parts.ts";
import type { Part } from "./places.ts";
import { offered, screenAt, type Screen } from "./screens.ts";
import { setTheme, useTheme, type Theme } from "./theme.ts";

const GROUPS = ["Apps", "Tools"] as const;

export const Brand = () => (
  <Link className="brand" to="/">
    <Seal value="queryguard" size={28} detail="small" label="" />
    QueryGuard
  </Link>
);

export function SideNav({ path, onSearch }: { path: string; onSearch: () => void }) {
  const current = screenAt(path);
  return (
    <div className="side-in night">
      <Brand />
      <button className="side-search" onClick={onSearch}>
        <Icon name="search" size={16} />
        Go to…
        <kbd>Ctrl K</kbd>
      </button>
      <nav className="side-nav" aria-label="Screens">
        {GROUPS.map((group) => (
          <div key={group}>
            <p className="side-group">{group}</p>
            <ul>
              {offered()
                .filter((s) => s.group === group && s.to !== "/account") // which is at the foot
                .map((s) => (
                  <Entry key={s.to} screen={s} path={path} open={s === current} />
                ))}
            </ul>
          </div>
        ))}
      </nav>
      {hosted && <Who />}
      <div className="side-foot">
        <ServerState />
        <ThemeSwitch />
      </div>
    </div>
  );
}

function Entry({ screen, path, open }: { screen: Screen; path: string; open: boolean }) {
  const waiting = useParts();
  const recording = useRecording();
  const demoOn = useDemoOn();
  const live = (screen.to === "/phone" && recording) || (screen.to === "/demo" && demoOn);
  const parts = open && waiting ? screen.parts : undefined;
  return (
    <li>
      <Link className={open ? "side-link open" : "side-link"} to={screen.to} aria-current={open && !parts ? "page" : undefined}>
        <Icon name={screen.icon} />
        {screen.name}
        {live && (
          <span className="live">
            <span className="dot" />
            {screen.to === "/phone" ? "Recording" : "On"}
          </span>
        )}
      </Link>
      {parts && (
        <ul className="side-parts">
          {parts.map((p) => (
            <li key={p.to}>
              <PartLink part={p} path={path} waiting={waiting?.[p.to] ?? 0} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function PartLink({ part, path, waiting }: { part: Part; path: string; waiting: number }) {
  return (
    <Link to={part.to} aria-current={path === part.to ? "page" : undefined}>
      {part.name}
      {waiting > 0 && <span className="waiting-count">{waiting}</span>}
    </Link>
  );
}

// Who is signed in, or the way to do so.
function Who() {
  const me = useMe();
  return (
    <Link className="side-who" to="/account">
      <Icon name="key" />
      <span>
        <strong>{me ? me.organisation : "Sign in"}</strong>
        <span>{me ? me.name : inThisBrowser() ? "or create an account" : "You joined by a link"}</span>
      </span>
    </Link>
  );
}

function ServerState() {
  const { up } = useServer();
  if (inThisBrowser())
    return (
      <p className="server-state">
        <span className="dot" />
        In this browser
      </p>
    );
  return (
    <p className={up === false ? "server-state off" : "server-state"}>
      <span className="dot" />
      {up === null ? "Looking for the server" : up ? "Server on" : "Server off"}
    </p>
  );
}

const THEMES: readonly (readonly [Theme, "screen" | "sun" | "moon", string])[] = [
  ["system", "screen", "As this device is set"],
  ["light", "sun", "Light"],
  ["dark", "moon", "Dark"],
];

export function ThemeSwitch() {
  const chosen = useTheme();
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Theme">
      {THEMES.map(([value, icon, name]) => (
        <label key={value} title={name} className={value === chosen ? "chosen" : undefined}>
          <input type="radio" name="theme" checked={value === chosen} aria-label={name} onChange={() => setTheme(value)} />
          <Icon name={icon} size={16} />
        </label>
      ))}
    </div>
  );
}

const IN_THE_BAR = 5;

// On a narrow screen an app's parts are at the bottom, under the thumb. If there are too many
// of them, the last place opens the menu, which has them all.
export function PartsBar({ path, onMore }: { path: string; onMore: () => void }) {
  const waiting = useParts();
  const all = screenAt(path)?.parts;
  if (!waiting || !all) return null;
  const parts = all.length > IN_THE_BAR ? all.slice(0, IN_THE_BAR - 1) : all;
  const rest = all.slice(parts.length);
  return (
    <nav className="parts-bar" aria-label="Parts of this app">
      {parts.map((p) => (
        <Link key={p.to} to={p.to} aria-current={path === p.to ? "page" : undefined}>
          <span className="parts-bar-mark">
            <Icon name={p.icon} size={21} />
            {(waiting[p.to] ?? 0) > 0 && <span className="waiting-count">{waiting[p.to]}</span>}
          </span>
          {p.short ?? p.name}
        </Link>
      ))}
      {rest.length > 0 && (
        <button aria-haspopup="dialog" aria-current={rest.some((p) => p.to === path) || undefined} onClick={onMore}>
          <span className="parts-bar-mark">
            <Icon name="more" size={21} />
          </span>
          More
        </button>
      )}
    </nav>
  );
}
