import { useContext, type CSSProperties } from "react";
import { Toaster } from "sonner";
import { AppContext } from "../../contexts/AppContext";
import type { AppContextType } from "../../types/AppContextType";
import useCanvasPrefsStore from "../../stores/CanvasPrefsStore";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import { ToastOffsets } from "../../constants/CanvasChrome";

export function Toast() {
  // Sonner's own `system` follows the OS, which is not necessarily the app's
  // theme: picking Light in APIWeave while the OS is dark used to give dark
  // toasts on a light page. The effective theme is the app's, not the OS's.
  const { darkMode } = useContext(AppContext) as AppContextType;
  // A page route hides the canvas, and with it the minimap: only the route that
  // can actually show the map pays for the wider right inset.
  const canvasCovered = useCanvasSurfaceStore((state) => state.isCovered);
  const minimapVisible = useCanvasPrefsStore((state) => state.minimapVisible);
  const offset = {
    bottom: ToastOffsets.bottom,
    right:
      !canvasCovered && minimapVisible
        ? ToastOffsets.minimapRight
        : ToastOffsets.right,
  };

  return (
    <Toaster
      // Bottom-right, above the status bar and the run-follow pill, and left of
      // the canvas action stack. The right inset only widens past the minimap
      // while that map is showing.
      position="bottom-right"
      offset={offset}
      closeButton
      expand
      theme={darkMode ? "dark" : "light"}
      // At most four at once (DESIGN.md §5). Sonner hides older ones while
      // their timers run, so warnings that come in numbers go through
      // `utils/toastQueue.ts` instead.
      visibleToasts={4}
      // Sonner paints its toasts from these variables under its own
      // attribute selectors, which outrank a class — so the float material
      // goes in here, not in `toastOptions.className`. The float shadow is
      // the one rule in index.css. Sonner writes `--width: 356px` into its
      // own inline style before spreading this one, so overriding it here
      // narrows every toast: 300px keeps the stack clear of the canvas zoom
      // controls at an 800px-wide window without shortening the text enough
      // to wrap.
      style={
        {
          "--width": "300px",
          "--normal-bg": "var(--aw-surface-float)",
          "--normal-border": "transparent",
          "--normal-text": "var(--aw-text-primary)",
          "--border-radius": "var(--aw-radius-lg)",
        } as CSSProperties
      }
      toastOptions={{
        duration: 4000,
        className: "font-sans text-body",
        style: {
          fontFamily: "inherit",
        },
      }}
    />
  );
}
