import { X } from "lucide-react";
import { IconButton } from "./IconButton";
import { Kbd } from "./Kbd";
import { StatusBarClearance } from "../../constants/CanvasChrome";
import type { CanvasTipProps } from "../../types/CanvasTipProps";

/** A single, non-blocking canvas hint, above the status bar. Never shown during a run, so it can have the run-follow pill's place. */
export function CanvasTip({ tip, shortcut, onDismiss }: CanvasTipProps) {
  return (
    <div
      className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2"
      style={{ bottom: StatusBarClearance }}
    >
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex items-center gap-2 rounded-(--aw-radius-lg) border border-border bg-surface-raised px-2 py-1.5 text-xs text-text-secondary shadow-node"
      >
        <span>{tip.text}</span>
        {shortcut && (
          <Kbd className="rounded-(--aw-radius-sm) border border-border bg-surface px-1 py-0.5 text-text-primary">
            {shortcut}
          </Kbd>
        )}
        <IconButton
          size="xs"
          variant="ghost"
          tooltip="Dismiss tip"
          aria-label="Dismiss canvas tip"
          onClick={onDismiss}
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </div>
    </div>
  );
}
