import "./shared/base.css";
import "./shared/ui.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { currentSpace, enterSpace, hosted, newSpace, spaceInHash } from "./shared/space.ts";
import { JoinSpace } from "./shell/JoinSpace.tsx";
import { worksOffline } from "./shell/offline.ts";
import { fetchScreens } from "./shell/screens.ts";

const root = createRoot(document.getElementById("root")!);

function open(space?: string) {
  if (space) enterSpace(space);
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

if (hosted) {
  const link = spaceInHash(location.hash);
  if (link) history.replaceState(null, "", location.pathname + location.search + link.rest);
  const mine = currentSpace();
  if (link && mine && link.space !== mine) root.render(<JoinSpace onJoin={() => open(link.space)} onStay={() => open(mine)} />);
  else open(link?.space ?? mine ?? newSpace());
} else open();
setTimeout(() => void fetchScreens().then(worksOffline), 3000);
