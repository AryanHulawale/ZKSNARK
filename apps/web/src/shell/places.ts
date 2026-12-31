// The parts of each screen: their addresses, names and pictures, without the code behind them.

import { INDUSTRIES } from "../industries/list.ts";
import type { IconName } from "../shared/icons.ts";
import { hosted } from "../shared/space.ts";

export type Part = { to: string; name: string; short?: string; icon: IconName }; // `short` for the bar at the foot of a phone's screen

export const PHONE_PARTS: readonly Part[] = [
  { to: "/phone", name: "Questions", icon: "ask" },
  { to: "/phone/privacy", name: "Privacy", icon: "hidden" },
  { to: "/phone/records", name: "Records", icon: "log" },
];

export const VERIFIER_PARTS: readonly Part[] = [
  { to: "/verifier", name: "Ask a phone", icon: "ask" },
  { to: "/verifier/attendance", name: "Attendance", icon: "verified" },
  { to: "/verifier/schedule", name: "Schedule", icon: "calendar" },
  { to: "/verifier/people", name: "People", icon: "people" },
  { to: "/verifier/reports", name: "Reports", icon: "chart" },
  { to: "/verifier/headcount", name: "Headcount", icon: "count" },
  { to: "/verifier/history", name: "History", icon: "log" },
  { to: "/verifier/connect", name: "Connect", icon: "link" },
];

export const ADMIN_PARTS: readonly Part[] = [
  { to: "/admin", name: "Overview", icon: "home" },
  { to: "/admin/zones", name: "Zones", icon: "map" },
  { to: "/admin/verifiers", name: "Verifiers", icon: "people" },
  { to: "/admin/limits", name: "Limits", icon: "limits" },
  ...(hosted ? [{ to: "/admin/users", name: "Users", icon: "key" } as const] : []),
  { to: "/admin/log", name: "Audit log", icon: "log" },
];

export const LAB_PARTS: readonly Part[] = [
  { to: "/lab", name: "Overview", icon: "home" },
  { to: "/lab/attacks", name: "Finding a phone", short: "Attacks", icon: "target" },
  { to: "/lab/limits", name: "What limits do", short: "Limits", icon: "limits" },
  { to: "/lab/use", name: "Everyday use", short: "Use", icon: "people" },
  { to: "/lab/fakes", name: "Fake locations", short: "Fakes", icon: "pin" },
];

export const DEVELOPER_PARTS: readonly Part[] = [
  { to: "/developers", name: "First steps", icon: "flag" },
  { to: "/developers/schedule", name: "Scheduled tasks", short: "Schedule", icon: "clock" },
  { to: "/developers/webhooks", name: "Webhooks", icon: "bell" },
  { to: "/developers/api", name: "API reference", short: "API", icon: "list" },
];

export const INDUSTRY_PARTS: readonly Part[] = [{ to: "/industries", name: "All", icon: "building" }, ...INDUSTRIES.map(({ id, name, icon }) => ({ to: `/industries/${id}`, name, icon }))];
