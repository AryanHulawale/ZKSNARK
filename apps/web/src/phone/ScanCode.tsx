// The code on a site's own screen. A phone's camera app opens it here by itself; there is
// also a scanner in the page, where the browser can read codes, and a box to paste a link.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { clock } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { Card, Note } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";

export function ScanCode({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const zones = s.rules.registry?.zones ?? [];
  const sites = zones.filter((z) => z.siteKey);
  const [link, setLink] = useState("");
  const [scanning, setScanning] = useState(false);
  if (sites.length === 0 && s.codes.length === 0 && s.scanned === null) return null;

  function paste(event: FormEvent) {
    event.preventDefault();
    if (link.trim()) void engine.scan(link);
    setLink("");
  }

  return (
    <Card
      title="Scan a site's code"
      about={
        <>
          {sites.length > 0 && `${sites.map((z) => z.name).join(", ")} ${sites.length === 1 ? "has" : "have"} a screen with a code that changes every 30 seconds. `}
          Being there counts only once you scan it.
        </>
      }
    >
      {s.scanned && (
        <div role="status">
          <Note icon="qr">{s.scanned}</Note>
        </div>
      )}
      <form className="one-line" onSubmit={paste}>
        <input type="text" aria-label="The code's link" placeholder="Paste the code's link" value={link} onChange={(e) => setLink(e.target.value)} />
        <button className="button secondary" type="submit" disabled={!link.trim()}>
          Use it
        </button>
        {canScan && (
          <button className="button" type="button" onClick={() => setScanning(!scanning)}>
            <Icon name="camera" />
            {scanning ? "Stop the camera" : "Scan"}
          </button>
        )}
      </form>
      {s.codes.length > 0 && (
        <p className="small quiet">
          Codes you can show: {s.codes.slice(0, 4).map((c) => `${zones.find((z) => z.zoneId === c.zoneId)?.name ?? c.zoneId} at ${clock(c.at)}`).join(", ")}.
        </p>
      )}
      {scanning && (
        <Scanner
          onFound={(text) => {
            setScanning(false);
            void engine.scan(text);
          }}
        />
      )}
    </Card>
  );
}

// Chrome on Android has this; TypeScript doesn't know it yet.
type Detector = { detect(image: HTMLVideoElement): Promise<{ rawValue: string }[]> };
const BarcodeDetector = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
const canScan = BarcodeDetector !== undefined && "mediaDevices" in navigator;

function Scanner({ onFound }: { onFound: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const found = useRef(onFound);
  found.current = onFound;

  useEffect(() => {
    let stream: MediaStream | undefined;
    let stopped = false;
    const detector = new BarcodeDetector!({ formats: ["qr_code"] });
    async function look() {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (stopped) return stream.getTracks().forEach((track) => track.stop());
      const v = video.current!;
      v.srcObject = stream;
      await v.play();
      while (!stopped) {
        const [code] = await detector.detect(v).catch(() => []);
        if (code) return found.current(code.rawValue);
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    look().catch(() => !stopped && setProblem("The camera didn't open. Allow it for this page, or use your camera app."));
    return () => {
      stopped = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (problem) return <p className="error">{problem}</p>;
  return <video ref={video} className="scanner" muted playsInline aria-label="What the camera sees" />;
}
