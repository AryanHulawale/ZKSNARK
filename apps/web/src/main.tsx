import "./shared/base.css";
import "./shared/ui.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { fetchScreens } from "./shell/screens.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
setTimeout(() => void fetchScreens(), 3000);
