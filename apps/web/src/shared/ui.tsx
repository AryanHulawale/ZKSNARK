// The parts every screen is made of (ui.css): a page's heading, panels, badges, messages,
// and what stands in for a list with nothing in it yet.

import { useId, type ReactNode } from "react";
import { Link } from "../router.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import type { Tone } from "./tone.ts";
import { Seal } from "./Seal.tsx";

export type { Tone };

export function PageHead({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

type CardProps = {
  title?: ReactNode;
  about?: ReactNode;
  actions?: ReactNode;
  foot?: ReactNode;
  flush?: boolean; // for a list or a table that fills the panel from edge to edge
  className?: string;
  children?: ReactNode;
};

export function Card({ title, about, actions, foot, flush, className, children }: CardProps) {
  const id = useId();
  return (
    <section className={className ? `card ${className}` : "card"} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h2 id={id}>{title}</h2>}
            {about && <p>{about}</p>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      {children && (flush ? children : <div className="card-body">{children}</div>)}
      {foot && <div className="card-foot">{foot}</div>}
    </section>
  );
}

export function Badge({ tone = "plain", icon, children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <span className={tone === "plain" ? "badge" : `badge ${tone}`}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

const NOTE_ICONS: Record<Tone, IconName> = { good: "check", wait: "alert", bad: "alert", info: "info", plain: "info" };

export function Note(props: { tone?: Tone; icon?: IconName; alert?: boolean; actions?: ReactNode; children: ReactNode }) {
  const { tone = "info", icon = NOTE_ICONS[tone], alert, actions, children } = props;
  return (
    <div className={`note ${tone}`} role={alert ? "alert" : undefined}>
      <Icon name={icon} />
      <div>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, actions, children }: { icon: IconName; title: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-mark">
        <Icon name={icon} size={22} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export const Stats = ({ children }: { children: ReactNode }) => <dl className="stats">{children}</dl>;

// With `to`, the whole tile leads to the page it sums up.
export function Stat({ icon, label, value, to, children }: { icon: IconName; label: string; value: ReactNode; to?: string; children?: ReactNode }) {
  return (
    <div className="card stat">
      <dt>
        <Icon name={icon} size={16} />
        {to ? <Link to={to}>{label}</Link> : label}
      </dt>
      <dd>
        <span className="numbers">{value}</span>
        {children && <span className="sub">{children}</span>}
      </dd>
    </div>
  );
}

// How much of something is used. It turns to a warning when all of it is.
export function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  const now = Math.min(value, max);
  return (
    <span className={value >= max ? "meter full" : "meter"} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={now}>
      <span style={{ width: `${(100 * now) / max}%` }} />
    </span>
  );
}

// A screen before it can be used: signing in, setting up, or what to do when it won't open.
export function Gate({ title, foot, children }: { title: string; foot?: ReactNode; children: ReactNode }) {
  return (
    <main className="gate">
      <div className="card">
        <Seal value="queryguard" size={64} label="" />
        <h1>{title}</h1>
        {children}
      </div>
      {foot && <p className="gate-foot">{foot}</p>}
    </main>
  );
}

export function Loading({ children }: { children: string }) {
  return (
    <main className="page" aria-busy="true">
      <p className="visually-hidden" role="status">
        {children}
      </p>
      <div className="loading" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </main>
  );
}
