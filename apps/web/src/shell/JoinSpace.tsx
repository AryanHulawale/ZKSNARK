// Somebody's link leads into their organisation, and this browser is in another one.

import { Empty } from "../shared/ui.tsx";
import "./shell.css";

export function JoinSpace({ onJoin, onStay }: { onJoin: () => void; onStay: () => void }) {
  return (
    <main className="page narrow">
      <div className="card">
        <Empty
          icon="qr"
          title="Join the organisation this link leads to?"
          actions={
            <>
              <button className="button" onClick={onJoin}>
                Join it
              </button>
              <button className="button secondary" onClick={onStay}>
                Stay where I am
              </button>
            </>
          }
        >
          This browser is in another organisation already. If you join this one, it leaves that, and you sign in again to go back. Only join
          somebody you know.
        </Empty>
      </div>
    </main>
  );
}
