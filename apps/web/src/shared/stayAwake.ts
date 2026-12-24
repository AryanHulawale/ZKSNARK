// Keep the display on, where the browser can: a page stops working when the screen goes dark.

import { useEffect } from "react";

export function useStayAwake(on = true): void {
  useEffect(() => {
    if (!on) return;
    let done = false;
    let lock: WakeLockSentinel | undefined;
    const hold = async () => {
      if (document.hidden) return; // the browser has let go of it, and gives none to a hidden page
      const held = await navigator.wakeLock?.request("screen").catch(() => undefined);
      if (done) return void held?.release();
      lock = held;
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [on]);
}
