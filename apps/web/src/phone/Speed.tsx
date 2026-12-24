// How long this device takes over a proof: the same test as `npm run bench` runs on a
// computer, so that a real phone's times can be put next to a laptop's.

import { useState } from "react";
import type { CircuitName } from "#core/circuit.ts";
import { measureSpeed, type Speed as Measured } from "#core/speed.ts";
import { Icon } from "../shared/Icon.tsx";
import { describe } from "../shared/http.ts";
import { verifyProof } from "../shared/proofs.ts";
import { prove } from "../shared/proving.ts";
import { copy } from "../shared/toast.tsx";
import { Card } from "../shared/ui.tsx";
import { deviceName, type Hints } from "./deviceName.ts";

const RUNS = 3;
const WHAT: Record<CircuitName, string> = { geofence: "where it was", headcount: "that it counts once in a headcount" };
const time = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

async function thisDevice(): Promise<string> {
  const data = (navigator as { userAgentData?: { getHighEntropyValues(names: string[]): Promise<Hints> } }).userAgentData;
  if (!data) return navigator.userAgent;
  return deviceName(await data.getHighEntropyValues(["model", "platform", "platformVersion", "fullVersionList"]), navigator.hardwareConcurrency);
}

export function Speed() {
  const [doing, setDoing] = useState<string | null>(null);
  const [result, setResult] = useState<{ speed: Measured; device: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function measure() {
    setProblem(null);
    setResult(null);
    setDoing("Sealing a full batch…");
    try {
      await new Promise((resolve) => setTimeout(resolve, 60)); // let the screen say so first
      const speed = await measureSpeed(
        {
          prove,
          verify: async (name, signals, proof) => (await verifyProof(name))(signals, proof),
          now: () => performance.now(),
          onStep: async (name, run) => {
            setDoing(run === 0 ? "Loading the files for a proof…" : `Proving ${WHAT[name]}, ${run} of ${RUNS}…`);
            if (run === 0) await verifyProof(name); // so that loading the key isn't timed
            await new Promise((resolve) => setTimeout(resolve, 60));
          },
        },
        RUNS,
      );
      setResult({ speed, device: await thisDevice() });
    } catch (error) {
      setProblem(describe(error));
    }
    setDoing(null);
  }

  const rows = result && [
    [`Sealing ${result.speed.readings.toLocaleString("en-IN")} readings`, result.speed.sealMs] as const,
    ...result.speed.circuits.flatMap(({ name, proveMs, verifyMs }) => [[`Proving ${WHAT[name]}`, proveMs] as const, ["Checking that proof", verifyMs] as const]),
  ];
  const text = result && rows && [`${result.device}`, ...rows.map(([what, ms]) => `${what}: ${Math.round(ms)} ms`), `Median of ${RUNS} runs.`].join("\n");

  return (
    <Card title="How fast is this phone?">
      <p>Proofs are made on the phone itself. This times one with the largest batch and the most complicated zone there can be.</p>
      {rows && (
        <>
          <table className="speed-table">
            <tbody>
              {rows.map(([what, ms], i) => (
                <tr key={i}>
                  <th scope="row">{what}</th>
                  <td className="numbers">{time(ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="quiet small">
            {result.device}. The middle time of {RUNS}.
          </p>
        </>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        <button className="button secondary" disabled={doing !== null} onClick={() => void measure()}>
          {doing ? <span className="spinner" /> : <Icon name="gauge" />}
          {doing ?? (result ? "Measure again" : "Measure it")}
        </button>
        {text && (
          <button className="button quiet" onClick={() => void copy(text, "The times")}>
            <Icon name="copy" />
            Copy the times
          </button>
        )}
      </div>
    </Card>
  );
}
