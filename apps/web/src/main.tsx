import "./shared/base.css";
import "./shared/ui.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { currentSpace, enterSpace, hosted, spaceInHash } from "./shared/space.ts";
import { JoinSpace } from "./shell/JoinSpace.tsx";
import { worksOffline } from "./shell/offline.ts";
import { fetchScreens } from "./shell/screens.ts";

const root = createRoot(document.getElementById("root")!);

function open() {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// A link into an organisation. What was loaded so far was for where this browser is now, so
// the page starts again in the other.
const link = hosted ? spaceInHash(location.hash) : undefined;
if (link) history.replaceState(null, "", location.pathname + location.search + link.rest);

function join(space: string) {
  enterSpace(space);
  if (currentSpace() === space) location.reload();
  else open(); // a browser that takes no cookies
}

if (link && link.space !== currentSpace()) {
  if (currentSpace()) root.render(<JoinSpace onJoin={() => join(link.space)} onStay={open} />);
  else join(link.space);
} else open();
setTimeout(() => void fetchScreens().then(worksOffline), 3000);
