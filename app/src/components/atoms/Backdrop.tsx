import { DialogBackdrop } from "@headlessui/react";
import { useDimsWindow } from "../../stores/WindowChromeStore";

/**
 * The veil's colour and opacity. Main mixes this same colour and opacity over
 * the native window controls (`BACKDROP` in electron/window_chrome.ts), so
 * change both together.
 */
const VEIL = "fixed inset-0 bg-text-primary/40 dark:bg-surface/80";

/**
 * The veil behind every dialog: render it inside the `Dialog`. It fades with
 * the dialog's transition, and while it is mounted it also dims the native
 * window controls, which sit above the page out of its reach.
 */
export function Backdrop() {
  useDimsWindow();
  return (
    <DialogBackdrop
      transition
      className={`${VEIL} transition-opacity duration-200 ease-out data-closed:opacity-0 data-leave:duration-150 data-leave:ease-in motion-reduce:transition-none`}
    />
  );
}

/**
 * The same veil for a modal surface that is not a Headless UI `Dialog` — the
 * Ctrl+B sidebar overlay. It is the click-outside target, so it takes the
 * click handler, and it dims the native controls like every other backdrop.
 */
export function Scrim({
  onClick,
  className = "",
}: {
  readonly onClick: () => void;
  readonly className?: string;
}) {
  useDimsWindow();
  return (
    <div
      className={`${VEIL} ${className}`}
      onClick={onClick}
      aria-hidden="true"
    />
  );
}
