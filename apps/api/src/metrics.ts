// Figures for a monitoring system, in the text format that Prometheus reads:
// https://prometheus.io/docs/instrumenting/exposition_formats/
//
// They count requests by route and answers by how they ended. No phone, person or place is
// in them, but how busy a server is can say something too, so they take a token.

import { createHash, timingSafeEqual } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";

const SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

const hash = (text: string) => createHash("sha256").update(text).digest();
const labels = (values: Record<string, string>) => Object.entries(values).map(([k, v]) => `${k}="${v.replace(/[\\"\n]/g, "_")}"`).join(",");

export class Metrics {
  readonly #token: Buffer;
  readonly #requests = new Map<string, number>();
  readonly #answers = new Map<string, number>();
  readonly #times = SECONDS.map(() => 0);
  #count = 0;
  #seconds = 0;
  readonly #delay = monitorEventLoopDelay({ resolution: 20 });

  constructor({ token }: { token: string }) {
    this.#token = hash(token);
    this.#delay.enable();
  }

  opens(authorization: string | undefined): boolean {
    const match = /^Bearer (\S+)$/.exec(authorization ?? "");
    return match !== null && timingSafeEqual(hash(match[1]), this.#token);
  }

  // `route` is the pattern a request matched, or nothing if it matched none.
  request(method: string, route: string | undefined, status: number, seconds: number): void {
    const key = labels({ method, route: route ?? "other", status: `${status}` });
    this.#requests.set(key, (this.#requests.get(key) ?? 0) + 1);
    this.#count += 1;
    this.#seconds += seconds;
    SECONDS.forEach((most, i) => { if (seconds <= most) this.#times[i] += 1; });
  }

  answer(state: string): void {
    this.#answers.set(state, (this.#answers.get(state) ?? 0) + 1);
  }

  text(now: Record<string, number | undefined>): string {
    const lines: string[] = [];
    const put = (name: string, type: "counter" | "gauge" | "histogram", help: string, values: [string, number][]) =>
      lines.push(`# HELP queryguard_${name} ${help}`, `# TYPE queryguard_${name} ${type}`, ...values.map(([suffix, value]) => `queryguard_${name}${suffix} ${value}`));
    put("requests_total", "counter", "Requests by route and status.", [...this.#requests].map(([key, n]) => [`{${key}}`, n]));
    put("request_seconds", "histogram", "How long requests took.", [
      ...SECONDS.map((most, i): [string, number] => [`_bucket{le="${most}"}`, this.#times[i]]),
      ['_bucket{le="+Inf"}', this.#count],
      ["_sum", Number(this.#seconds.toFixed(6))],
      ["_count", this.#count],
    ]);
    put("answers_total", "counter", "Answers from phones, by how the question ended.", [...this.#answers].map(([state, n]) => [`{${labels({ state })}}`, n]));
    for (const [name, value] of Object.entries(now)) if (value !== undefined) put(name, "gauge", GAUGES[name] ?? name, [["", value]]);
    put("uptime_seconds", "gauge", "Since the server started.", [["", Math.round(process.uptime())]]);
    put("memory_bytes", "gauge", "Memory the server's process holds.", [["", process.memoryUsage.rss()]]);
    put("event_loop_delay_seconds", "gauge", "The 99th percentile since it was last read: over 0.1 the server is overloaded.", [["", this.#delay.percentile(99) / 1e9 || 0]]);
    this.#delay.reset();
    return `${lines.join("\n")}\n`;
  }
}

const GAUGES: Record<string, string> = {
  phones: "Phones registered.",
  verifiers: "Verifier accounts.",
  questions_waiting: "Questions no phone has answered yet.",
  webhooks_waiting: "Webhooks that haven't got through yet.",
  log_entries: "Entries in the audit log.",
  database_bytes: "Size of the database.",
  backup_age_seconds: "Since the latest backup.",
};
