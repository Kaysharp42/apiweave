import {
  Ban,
  Check,
  Clock,
  LoaderCircle,
  Minus,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import type { RunStatusGlyphProps } from "../../types/RunStatusGlyphProps";

const GLYPHS: Record<RunStatusGlyphProps["status"], { icon: LucideIcon; className: string }> = {
  completed: { icon: Check, className: "text-status-success" },
  failed: { icon: X, className: "text-status-error" },
  running: { icon: LoaderCircle, className: "text-status-running animate-spin motion-reduce:animate-none" },
  pending: { icon: Clock, className: "text-text-muted" },
  cancelled: { icon: Ban, className: "text-text-muted" },
  interrupted: { icon: TriangleAlert, className: "text-status-warning" },
  skipped: { icon: Minus, className: "text-text-muted" },
  none: { icon: Minus, className: "text-text-muted" },
};

/**
 * A run's status as one small glyph. A pass is a green check, a failure a red
 * cross, a running run an amber ring and an interruption an amber triangle; the
 * states that are no outcome stay muted. Every status has its own shape, so
 * none is told apart by colour alone.
 */
export function RunStatusGlyph({ status, className = "" }: RunStatusGlyphProps) {
  const { icon: Icon, className: tone } = GLYPHS[status];
  const label = status === "none" ? "Never run" : RUN_STATUS_BADGE[status].label;
  return (
    <Icon
      role="img"
      aria-label={label}
      className={`h-3.5 w-3.5 shrink-0 ${tone} ${className}`}
      strokeWidth={status === "failed" ? 2.5 : 2}
    />
  );
}
