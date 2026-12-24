import { useEffect, useState } from "react";
import { Loading } from "../shared/ui.tsx";
import { PhoneApp } from "./PhoneApp.tsx";
import { isNewPhone, phoneEngine, runningPhone } from "./running.ts";
import { Welcome } from "./Welcome.tsx";

export function PhoneScreen() {
  const [engine, setEngine] = useState(runningPhone);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (engine) return;
    let current = true;
    void isNewPhone().then((isNew) => current && (isNew ? setAsking(true) : setEngine(phoneEngine())));
    return () => void (current = false);
  }, [engine]);

  if (engine) return <PhoneApp engine={engine} />;
  if (asking) return <Welcome onStart={(mode) => setEngine(phoneEngine(mode))} />;
  return <Loading>Opening this phone…</Loading>;
}
