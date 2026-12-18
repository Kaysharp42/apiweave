import { Ban, Clock, LoaderCircle, Minus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { RunMarkSymbolProps } from "../../types/RunMarkSymbolProps";

/** The same glyphs as `RunStatusGlyph`, so a mark in a chart reads as the glyph in the list beside it. */
const SYMBOLS: Record<RunMarkSymbolProps["status"], { icon: LucideIcon; className: string; strokeWidth: number }> = {
  failed: { icon: X, className: "text-status-error", strokeWidth: 3.5 },
  running: { icon: LoaderCircle, className: "text-status-running", strokeWidth: 2.5 },
  pending: { icon: Clock, className: "text-text-muted", strokeWidth: 2.5 },
  cancelled: { icon: Ban, className: "text-text-muted", strokeWidth: 2.5 },
  interrupted: { icon: TriangleAlert, className: "text-status-warning", strokeWidth: 2.5 },
  skipped: { icon: Minus, className: "text-text-muted", strokeWidth: 3 },
};

/**
 * What a chart or strip draws for a run that is not a bar: a cross, a spinner
 * ring, a clock, a slashed circle, a triangle or a dash — one shape per status,
 * so colour is never the only thing that tells them apart. Decorative: the
 * mark that holds it names the run.
 */
export function RunMarkSymbol({ status }: RunMarkSymbolProps) {
  const { icon: Icon, className, strokeWidth } = SYMBOLS[status];
  return <Icon aria-hidden="true" className={`h-3 w-3 shrink-0 ${className}`} strokeWidth={strokeWidth} />;
}
