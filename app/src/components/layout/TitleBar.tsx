import { isDesktopShell } from "../../utils/isDesktopShell";
import useWindowChromeStore from "../../stores/WindowChromeStore";
import { dragStyle } from "../../utils/windowDragStyles";
import { appName } from "@shared/utils/appName";

// Standalone window chrome for the desktop app. The title bar is hidden
// (`titleBarStyle: "hidden"`/`"hiddenInset"` in electron/main.ts), so this bar
// provides the drag handle via Electron's `-webkit-app-region` CSS and the app's
// brand where the native bar would have been.
//
// The app shell draws its own drag regions and claims the window chrome, so this
// bar steps aside rather than stacking a second, near-empty bar above it. Routes
// outside the shell — the 404 page, a failed workspace load — still get this
// one, and it is their only way to move the window.
export function TitleBar() {
  const shellOwnsChrome = useWindowChromeStore((s) => s.shellOwnsChrome);

  if (!isDesktopShell()) return null;
  if (shellOwnsChrome) return null;

  return (
    <div
      // The shell's top-row height, which is also the native controls overlay's
      // (`NATIVE_CONTROLS_HEIGHT`), and the same right-hand reservation
      // (`aw-drag-row`) so the bar never grows content under those controls.
      style={dragStyle}
      className="aw-title-bar aw-top-row aw-drag-row flex shrink-0 select-none items-center gap-3 border-b border-border bg-surface-raised pl-4"
    >
      {/* The brand matches the shell's sidebar head, so the error and 404
          screens wear the same chrome as the app instead of a differently
          styled bar. Those screens have no app controls to put between the
          two, which is the only difference. */}
      {/* 28px, below the master's 32px floor: the small mark. */}
      <img
        src="/apiweave-small.svg"
        alt=""
        className="h-7 w-7 rounded-(--aw-radius-sm) object-cover pointer-events-none"
      />
      <span className="font-sans text-heading font-extrabold tracking-tight text-text-primary pointer-events-none">
        {appName()}
      </span>
    </div>
  );
}
