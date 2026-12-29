// Checks a receipt: one answer in a file, with everything it takes to tell that nobody
// changed it. All of it happens in this browser; the file isn't sent anywhere.

import { useEffect, useState, type ReactNode } from "react";
import { circuitFingerprint } from "#core/device.ts";
import type { LogJson, SignedHead } from "#core/log.ts";
import { checkReceipt, readReceipt, type Receipt, type ReceiptVerdict } from "#core/receipt.ts";
import { provedText } from "../shared/answerText.ts";
import { Assurance } from "../shared/Assurance.tsx";
import { onRecordText, ORDER_UNSHOWN } from "../shared/auditText.ts";
import { Copyable } from "../shared/Copyable.tsx";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { FileBox, openFile, Pick, useDrop } from "../shared/FilePick.tsx";
import { clock, day, sentence } from "../shared/format.ts";
import { describe, get } from "../shared/http.ts";
import { verifyProof } from "../shared/proofs.ts";
import { Seal } from "../shared/Seal.tsx";
import { needSecurePage } from "../shared/storage.ts";
import { serverNow } from "../shared/time.ts";
import { Badge, Card, Note, PageHead } from "../shared/ui.tsx";
import { logNow, type LogNow } from "./logNow.ts";
import "./check.css";

const RECEIPTS = ".json,application/json";

type Checked = { receipt: Receipt; verdict: ReceiptVerdict };

export function CheckScreen() {
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function open(text: string) {
    setChecked(null);
    setProblem(null);
    const receipt = readReceipt(text);
    if (!receipt) return setProblem("That isn't a QueryGuard receipt. A verifier saves one from an answer on the Verifier screen.");
    setBusy(true);
    try {
      needSecurePage();
      setChecked({ receipt, verdict: await checkReceipt(receipt, await verifyProof("geofence")) });
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setBusy(false);
    }
  }

  const take = (file: File) =>
    void openFile(file).then(
      ({ text }) => open(text),
      (error: Error) => {
        setChecked(null);
        setProblem(error.message);
      },
    );
  const drop = useDrop(take);

  return (
    <main className="page" {...drop.on}>
      <PageHead title="Check a receipt" actions={checked && <Pick className="button secondary" accept={RECEIPTS} onTake={take}>Check another</Pick>}>
        A receipt is an answer that a verifier saved as a file. This works out again whether the phone really proved it, and whether anything in it was
        changed since.
      </PageHead>
      {!checked && (
        <FileBox icon="receipt" title={busy ? "Checking…" : "Open a receipt"} accept={RECEIPTS} busy={busy} over={drop.over} onTake={take}>
          It is checked in this browser, and isn't sent anywhere.
        </FileBox>
      )}
      <div className="check-found" aria-live="polite">
        {problem && <Note tone="bad">{problem}</Note>}
        {checked && (checked.verdict.valid ? <Holds receipt={checked.receipt} verdict={checked.verdict} /> : <Fails reason={checked.verdict.reason} />)}
      </div>
    </main>
  );
}

function Fails({ reason }: { reason: string }) {
  return (
    <section className="card check-fails">
      <Badge tone="bad" icon="denied">
        Doesn't hold
      </Badge>
      <h2>Don't rely on this receipt</h2>
      <p>{reason}</p>
      <p className="quiet">Either the file was changed after it was saved, or it was never a true one.</p>
    </section>
  );
}

function Holds({ receipt, verdict }: { receipt: Receipt; verdict: Extract<ReceiptVerdict, { valid: true }> }) {
  const { result, edition, log } = receipt;
  const { verifier, authorizer, head } = verdict;
  const denied = result.state === "denied";
  return (
    <div className="columns">
      <div className="stack">
        <section className="plate">
          <Seal value={result.proofs![0].root} size={132} draw label="Seal of the batch the proof came from" />
          <div>
            <Badge tone="good" icon="check">
              Holds
            </Badge>
            <h2>{sentence(`The phone was ${provedText(result, edition.registry.zones)}`)}</h2>
            <p className="quiet">
              Every signature and proof in the file is right.
              {denied && " The answer was still denied, because the evidence behind it wasn't good enough."}
            </p>
          </div>
        </section>
        <Card title="What it says">
          <dl className="facts">
            <Fact name="Asked by">
              {verifier.name}, {verifier.organisation}
            </Fact>
            <Fact name="For">{result.purpose}</Fact>
            <Fact name="Asked on">
              {day(result.issuedAt)} at {clock(result.issuedAt)}
            </Fact>
            <Fact name="Phone">
              <span className="id">{result.deviceId}</span>
            </Fact>
            <Fact name="Evidence">
              <Assurance result={result} />
            </Fact>
            <Fact name="What came first">{head && log ? onRecordText(log) : ORDER_UNSHOWN}</Fact>
            {head && (
              <Fact name="The log today">
                <Today head={head} logKey={edition.registry.logKey} />
              </Fact>
            )}
          </dl>
        </Card>
      </div>
      <Card title="What only you can check">
        <div className="stack">
          <p>
            Anybody can make an admin's key. This receipt counts if edition {edition.registry.version} of the rules was signed by the admin you trust, so
            compare this key with what they tell you.
          </p>
          <dl className="facts stacked">
            <Fact name="Admin's key">
              <Fingerprint of={authorizer} />
            </Fact>
            <Fact name="Circuit key">
              <CircuitKey />
            </Fact>
          </dl>
          <p className="quiet small">This page and the circuit key came from this server. To check without relying on it, run this in your own copy of QueryGuard:</p>
          <Copyable value="npm run check -- the-file.json" what="Command" />
        </div>
      </Card>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

const TODAY: Record<LogNow, string> = {
  same: "This server still has all of it, and its log has only grown since.",
  changed: "This server's log no longer begins with what it held when the receipt was saved. The server changed it, and its signature is on both versions.",
  elsewhere: "The receipt came from another server, whose log can't be looked up here.",
  unclear: "This server's log can't be checked at the moment.",
};

function Today({ head, logKey }: { head: SignedHead; logKey: string | undefined }) {
  const [found, setFound] = useState<LogNow | null>(null);
  useEffect(() => {
    let current = true;
    void get<LogJson>(`/api/log?since=${head.size}`)
      .then((offered) => logNow(head, offered, logKey, serverNow()))
      .catch((): LogNow => "unclear")
      .then((now) => current && setFound(now));
    return () => void (current = false);
  }, [head, logKey]);
  if (!found) return <>Looking it up…</>;
  return <span className={found === "changed" ? "error" : undefined}>{TODAY[found]}</span>;
}

function CircuitKey() {
  const [text, setText] = useState("…");
  useEffect(() => {
    void get<object>("/circuit/geofence_vkey.json")
      .then(circuitFingerprint)
      .then(setText, () => setText("It didn't load"));
  }, []);
  return <span className="fingerprint">{text}</span>;
}
