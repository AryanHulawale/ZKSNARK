// Somebody's link leads to their space, and this browser has one already.

import { Empty } from "../shared/ui.tsx";
import "./shell.css";

export function JoinSpace({ onJoin, onStay }: { onJoin: () => void; onStay: () => void }) {
  return (
    <main className="page narrow">
      <div className="card">
        <Empty
          icon="qr"
          title="Join the space this link leads to?"
          actions={
            <>
              <button className="button" onClick={onJoin}>
                Join it
              </button>
              <button className="button secondary" onClick={onStay}>
                Stay in mine
              </button>
            </>
          }
        >
          This browser already has a QueryGuard space, with its own zones and phones. If you join another one, you leave yours. Only join a space of
          somebody you know.
        </Empty>
      </div>
    </main>
  );
}
