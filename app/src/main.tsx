import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { UpdateStatusProvider } from "./contexts/UpdateStatusContext";
import { TitleBar } from "./components/layout/TitleBar";
// Bundled fonts: DM Sans for the UI and JetBrains Mono for code. Imported through
// Vite rather than CSS @import so the font files are content-hashed and served
// from app://local; the app makes no third-party font request on launch.
// `opsz.css` is the variable face with both the weight and optical-size axes;
// base.css pins the optical size (DESIGN.md §3).
import "@fontsource-variable/dm-sans/opsz.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-600.css";
// @ts-expect-error - CSS module type declaration handled by Vite
import "./index.css";
import { desktop, git } from "./utils/apiweaveClient";
import { isDesktopShell } from "./utils/isDesktopShell";
import { isWebInterface } from "./utils/isWebInterface";
import { installWebBridge } from "./utils/webBridge";
// In a browser, loading this signs in, so it is done before the code below runs.
import "./utils/pageStorage";
import {
  confirmCloseAll,
  hasUnsavedEdits,
} from "./stores/PendingEditsStore";
import {
  editsSettleEnded,
  noteAgentBranch,
  settleForAgent,
} from "./stores/AgentSwitchHold";
import { ErrorBoundary } from "./components/molecules/ErrorBoundary";
import { UnsavedChangesDialog } from "./components/organisms/UnsavedChangesDialog";

// The frameless window draws its own title bar and reserves its height from
// the viewport via the .desktop-shell CSS in index.css.
if (isDesktopShell()) document.documentElement.classList.add("desktop-shell");

// In a browser there is no preload: the bridge is HTTP, and the browser's own
// prompt stands in for main's question before a close.
if (isWebInterface()) {
  installWebBridge();
  window.addEventListener("beforeunload", (event) => {
    if (hasUnsavedEdits()) event.preventDefault();
  });
}

// Main asks before the window closes or the app quits. Registered here, outside
// React, so it answers even when the tree failed to render.
desktop.onCloseRequested(confirmCloseAll);
// And before an agent opens another branch: unsaved edits stay on this one.
git.onEditsSettleRequested(settleForAgent);
git.onAgentBranch(noteAgentBranch);
git.onEditsSettleEnded((workspaceId) => void editsSettleEnded(workspaceId));

// UpdateStatusProvider sits above the router and outside App so the one IPC
// subscription survives navigation — the nav-bar dot, the ready-to-install
// banner and the Updates panel all read from it. Main creates the window only
// after its services are up (a failed start ends in a native error box), so
// there is no "still booting" state for the renderer to wait out.
// The boundary keeps one render error from blanking the window; the title bar
// stays outside it so the window can still be moved and closed. The
// unsaved-changes dialog stays outside it too: quit, sign-out and the
// fallback's Reload all wait on its answer, from any route and even when the
// tree failed to render.
const tree = (
  <>
    <ErrorBoundary name="app">
      <UpdateStatusProvider>
        <App />
      </UpdateStatusProvider>
    </ErrorBoundary>
    <UnsavedChangesDialog />
  </>
);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <div className="flex flex-col" style={{ height: "100vh" }}>
      <TitleBar />
      <div className="min-h-0 flex-1 overflow-auto">{tree}</div>
    </div>
  </StrictMode>,
);
