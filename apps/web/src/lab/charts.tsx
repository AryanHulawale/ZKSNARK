// The lab's charts, drawn as plain SVG at the size they are shown. Every one can be read
// without a pointer: the ends are named, the arrow keys move the reading line, and a table
// underneath holds the numbers.

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { Icon } from "../shared/Icon.tsx";
import { GUARD, OTHER } from "./colours.ts";
import { beside, linearScale, logScale, long, percent, stackDots } from "./scale.ts";

export type Range = { median: number[]; low: number[]; high: number[] };
export type Line = {
  name: string;
  colour: string;
  range: Range;
  shade?: boolean; // the middle 80% of the phones
  wide?: boolean; // drawn wider, so that a line on top of it doesn't hide it
  end?: string[]; // its name beside its end, a line of text each
  shift?: number; // px to move that name down, away from another
};

// How wide the element is, in pixels, now and after it changes.
function useWidth(box: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [box]);
  return width;
}

// A readout goes when the mouse leaves the chart. A finger leaves with every tap, so what it
// tapped stays until it taps somewhere else.
const whenGone = (clear: () => void) => (event: PointerEvent) => {
  if (event.pointerType === "mouse") clear();
};

// The box with the values at a point of a chart.
function Readout(props: { x: number; y?: number; chart: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => setLeft(beside(props.x, box.current?.offsetWidth ?? 0, props.chart)));
  return (
    <div className="tip" ref={box} style={{ left, top: props.y }} role="status">
      {props.children}
    </div>
  );
}

const path = (points: (readonly [number, number])[]) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

export function Legend(props: { items: { name: string; colour: string; block?: boolean }[] }) {
  return (
    <ul className="legend">
      {props.items.map(({ name, colour, block }) => (
        <li key={name}>
          <span className={block ? "key block" : "key"} style={{ background: colour }} />
          {name}
        </li>
      ))}
    </ul>
  );
}

export function Table(props: { head: string[]; rows: ReactNode[][]; caption: string }) {
  return (
    <details className="more numbers-table">
      <summary>
        Show the numbers
        <Icon name="chevron" size={16} />
      </summary>
      <div className="table-scroll">
        <table className="table numbers">
          <caption className="visually-hidden">{props.caption}</caption>
          <thead>
            <tr>
              {props.head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const TENS = [0.1, 1, 10, 100, 1000, 10_000];
const ROOM = { top: 10, bottom: 42, left: 48 };

// Distances on a scale of tens, against steps: questions, nights or organisations.
export function LineChart(props: {
  label: string; // what the chart shows, for those who can't see it
  steps: readonly number[];
  ticks: readonly number[];
  stepName: (step: number) => string; // "after 12 questions"
  axisName: string;
  lines: Line[];
  low: number;
  high: number;
  mark?: { at: number; name: string; atEnd?: boolean }; // a line across, named at its start or its end
  dots?: boolean; // a dot at each step, where there are only a few
  height?: number;
  endRoom?: number; // px at the right for the names, where the chart is wide enough to have them
}) {
  const { steps, lines, low, high, mark, height = 300, endRoom = 16 } = props;
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [at, setAt] = useState<number | null>(null);

  const named = width > 560;
  const [left, right, top, bottom] = [ROOM.left, Math.max(ROOM.left + 40, width - (named ? endRoom : 16)), ROOM.top, height - ROOM.bottom];
  const x = linearScale(steps[0], steps[steps.length - 1], left, right);
  const y = logScale(low, high, bottom, top);

  function point(event: PointerEvent<SVGSVGElement>) {
    const from = event.currentTarget.getBoundingClientRect().left;
    const away = steps.map((s) => Math.abs(x(s) - (event.clientX - from)));
    setAt(away.indexOf(Math.min(...away)));
  }

  function move(event: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (event.key === "Escape") setAt(null);
    if (!by) return;
    event.preventDefault();
    setAt((now) => Math.min(steps.length - 1, Math.max(0, (now ?? -1) + by)));
  }

  return (
    <div className="chart" ref={box} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={props.label}
          tabIndex={0}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={whenGone(() => setAt(null))}
          onKeyDown={move}
          onBlur={() => setAt(null)}
        >
          {TENS.filter((v) => v >= low && v <= high).map((v) => (
            <g key={v}>
              <line className="grid" x1={left} x2={right} y1={y(v)} y2={y(v)} />
              <text className="tick" x={left - 8} y={y(v) + 4} textAnchor="end">
                {long(v)}
              </text>
            </g>
          ))}
          {props.ticks.map((t) => (
            <text key={t} className="tick" x={x(t)} y={bottom + 18} textAnchor="middle">
              {t}
            </text>
          ))}
          <text className="axis-name" x={(left + right) / 2} y={height - 5} textAnchor="middle">
            {props.axisName}
          </text>
          {lines.map(({ name, colour, range, shade }) =>
            shade ? (
              <path
                key={name}
                className="shade"
                fill={colour}
                d={`${path([...steps.map((s, i) => [x(s), y(range.high[i])] as const), ...steps.map((s, i) => [x(s), y(range.low[i])] as const).reverse()])}Z`}
              />
            ) : null,
          )}
          {mark && (
            <g>
              <line className="mark" x1={left} x2={right} y1={y(mark.at)} y2={y(mark.at)} />
              <text className="tick" x={mark.atEnd ? right - 4 : left + 6} y={y(mark.at) + (mark.atEnd ? -7 : 15)} textAnchor={mark.atEnd ? "end" : "start"}>
                {mark.name}
              </text>
            </g>
          )}
          {at !== null && <line className="reading" x1={x(steps[at])} x2={x(steps[at])} y1={top} y2={bottom} />}
          {lines.map(({ name, colour, range, wide }) => (
            <path key={name} className="line" stroke={colour} strokeWidth={wide ? 5 : 2} d={path(steps.map((s, i) => [x(s), y(range.median[i])] as const))} />
          ))}
          {lines.map(({ name, colour, range }) =>
            steps.map((s, i) => (props.dots || i === at ? <circle key={`${name} ${s}`} className="dot" cx={x(s)} cy={y(range.median[i])} r={i === at ? 5.5 : 4.5} fill={colour} /> : null)),
          )}
          {lines.map(({ name, end = [], shift = 0, range }) =>
            (named ? end : []).map((text, i) => (
              <text key={`${name} ${i}`} className="end" x={right + 10} y={y(range.median[steps.length - 1]) + shift + 4 + (i - (end.length - 1) / 2) * 15}>
                {text}
              </text>
            )),
          )}
        </svg>
      )}
      {at !== null && (
        <Readout x={x(steps[at])} chart={width}>
          <p>{props.stepName(steps[at])}</p>
          <ul>
            {lines.map(({ name, colour, range }) => (
              <li key={name}>
                <span className="key" style={{ background: colour }} />
                <strong>{long(range.median[at])}</strong> {name}
              </li>
            ))}
          </ul>
        </Readout>
      )}
    </div>
  );
}

export type Strip = { name: string; note: string; colour: string; values: number[]; below: number };

// A dot for every phone, along one scale of widths, a strip for each kind of guard.
export function StripChart(props: { label: string; strips: Strip[]; high: number; limit: { at: number; name: string } }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [near, setNear] = useState<{ x: number; y: number; value: number } | null>(null);
  const [each, slot, top] = [84, 6, 26];
  const height = top + each * props.strips.length + 40;
  const wide = width > 560;
  const [left, right] = [wide ? 190 : 12, width - 16];
  const x = linearScale(0, props.high, left, right);
  const floor = (row: number) => top + each * (row + 1) - 14;
  const dots = props.strips.map((s, row) => {
    const placed = stackDots(s.values, slot);
    const rise = Math.min(7, (each - (wide ? 24 : 40)) / Math.max(1, ...placed.map((d) => d.level)));
    return placed.map((d) => ({ x: x(d.at), y: floor(row) - 5 - d.level * rise, value: d.value }));
  });

  function point(event: PointerEvent<SVGSVGElement>) {
    const from = event.currentTarget.getBoundingClientRect();
    const [px, py] = [event.clientX - from.left, event.clientY - from.top];
    const closest = dots.flat().reduce<{ d: number; dot: (typeof dots)[0][0] } | null>((best, dot) => {
      const d = Math.hypot(dot.x - px, dot.y - py);
      return best && best.d <= d ? best : { d, dot };
    }, null);
    setNear(closest && closest.d < 20 ? closest.dot : null);
  }

  return (
    <div className="chart" ref={box} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={props.label}
          tabIndex={-1}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={whenGone(() => setNear(null))}
          onBlur={() => setNear(null)}
        >
          {[0, 100, 200, 300, 400].filter((v) => v <= props.high).map((v) => (
            <g key={v}>
              <line className="grid" x1={x(v)} x2={x(v)} y1={top} y2={height - 34} />
              <text className="tick" x={x(v)} y={height - 18} textAnchor={v === props.high ? "end" : "middle"}>
                {v} m
              </text>
            </g>
          ))}
          {props.strips.map((s, row) => (
            <g key={s.name + s.note}>
              <line className="floor" x1={left} x2={right} y1={floor(row)} y2={floor(row)} />
              {dots[row].map((d, i) => (
                <circle key={i} cx={d.x} cy={d.y} r={3.2} fill={s.colour} fillOpacity={0.8} />
              ))}
            </g>
          ))}
          <line className="mark" x1={x(props.limit.at)} x2={x(props.limit.at)} y1={top - 8} y2={height - 34} />
          <text className="tick" x={x(props.limit.at)} y={12} textAnchor="middle">
            {props.limit.name}
          </text>
          {props.strips.map((s, row) => (
            <g key={s.name + s.note}>
              <text className="end strip-name" x={wide ? 0 : left} y={wide ? floor(row) - 30 : floor(row) - each + 26}>
                {s.name}
                {wide ? null : `, ${s.note}`}
              </text>
              {wide && (
                <text className="tick" x={0} y={floor(row) - 12}>
                  {s.note}
                </text>
              )}
            </g>
          ))}
          {near && <circle className="chosen-dot" cx={near.x} cy={near.y} r={5.5} />}
        </svg>
      )}
      {near && (
        <Readout x={near.x} y={near.y - 14} chart={width}>
          <strong>{long(near.value)}</strong> wide
        </Readout>
      )}
    </div>
  );
}

export type Way = {
  name: string;
  short?: string; // what stands beside its dot, if not the name
  confirmed: number;
  error: number;
  ours: boolean;
  side?: "left" | "right"; // of its dot
  drop?: number; // px to move the name down, away from another
};

// What each way of answering gives an honest verifier, against what it gives an attacker. Our
// own settings are joined by a line, under a name of their own.
export function WaysChart(props: { label: string; ways: Way[]; oursName: string; low: number; high: number }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [near, setNear] = useState<Way | null>(null);
  const [height, right, bottom] = [380, width - 20, 380 - ROOM.bottom];
  const x = linearScale(0, 1, ROOM.left + 14, right - 14);
  const y = logScale(props.low, props.high, bottom, ROOM.top);
  const ours = props.ways.filter((w) => w.ours);
  const highest = Math.min(...ours.map((w) => y(w.error)));

  function point(event: PointerEvent<SVGSVGElement>) {
    const from = event.currentTarget.getBoundingClientRect();
    const away = props.ways.map((w) => Math.hypot(x(w.confirmed) - (event.clientX - from.left), y(w.error) - (event.clientY - from.top)));
    const best = away.indexOf(Math.min(...away));
    setNear(away[best] < 28 ? props.ways[best] : null);
  }

  return (
    <div className="chart" ref={box} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={props.label}
          tabIndex={-1}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={whenGone(() => setNear(null))}
          onBlur={() => setNear(null)}
        >
          {TENS.filter((v) => v >= props.low && v <= props.high).map((v) => (
            <g key={v}>
              <line className="grid" x1={ROOM.left} x2={right} y1={y(v)} y2={y(v)} />
              <text className="tick" x={ROOM.left - 8} y={y(v) + 4} textAnchor="end">
                {long(v)}
              </text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <text key={v} className="tick" x={x(v)} y={bottom + 18} textAnchor="middle">
              {percent(v)}
            </text>
          ))}
          <text className="axis-name" x={(ROOM.left + right) / 2} y={height - 5} textAnchor="middle">
            true visits confirmed
          </text>
          <path className="line" stroke={GUARD} strokeWidth={2} d={path(ours.map((w) => [x(w.confirmed), y(w.error)] as const))} />
          <text className="end strip-name" x={right} y={highest - 17} textAnchor="end">
            {props.oursName}
          </text>
          {props.ways.map((w) => {
            const before = w.side === "left";
            return (
              <g key={w.name}>
                <circle className="dot" cx={x(w.confirmed)} cy={y(w.error)} r={near === w ? 7 : 5.5} fill={w.ours ? GUARD : OTHER} />
                <text className="end" x={x(w.confirmed) + (before ? -11 : 11)} y={y(w.error) + 4 + (w.drop ?? 0)} textAnchor={before ? "end" : "start"}>
                  {w.short ?? w.name}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {near && (
        <Readout x={x(near.confirmed)} y={y(near.error) + 14} chart={width}>
          <p>{near.name}</p>
          <ul>
            <li>
              <strong>{percent(near.confirmed)}</strong> of true visits confirmed
            </li>
            <li>
              <strong>{near.error === 0 ? "0 m" : long(near.error)}</strong> from the best guess to the phone
            </li>
          </ul>
        </Readout>
      )}
    </div>
  );
}

// One whole split into parts, as a thin bar. The numbers stand beside it in its table.
// A number beside such a bar. On a phone there is no room for the table's head, so it says
// itself what it is, unless it is nothing.
export function Share({ of, is }: { of: number; is: string }) {
  return (
    <td data-is={is} data-none={of < 0.005 || undefined}>
      {percent(of)}
    </td>
  );
}

export function Parts(props: { parts: { name: string; share: number; colour: string }[] }) {
  const id = useId();
  const shown = props.parts.filter((p) => p.share >= 0.002);
  const text = shown.map((p) => `${p.name} ${percent(p.share)}`).join(", ");
  return (
    <span className="parts" role="img" aria-label={text} title={text}>
      {shown.map((p) => (
        <span key={`${id} ${p.name}`} style={{ flexGrow: p.share, background: p.colour }} />
      ))}
    </span>
  );
}

