import type { LucideIcon } from "lucide-react";

/** How a step, or a folded chapter, looks in one run state. */
export interface NodeStatusStyle {
  /** Border colour. color-mix against the status token so both themes are right. */
  readonly border: string;
  /** Glow shadow token for the glow layer, or null for a flat state. */
  readonly glow: string | null;
  /** Animation applied to the glow layer. */
  readonly glowMotion: string;
  /** Base opacity of the glow layer, before any animation. */
  readonly glowRest: string;
  /** The status glyph, or null at idle (the absence *is* the idle state). */
  readonly icon: LucideIcon | null;
  readonly iconClass: string;
  readonly ariaLabel: string;
  /** Socket colour for the outgoing edge, so handle and edge agree. Null keeps the resting socket. */
  readonly handleColor: string | null;
  /**
   * Slab background. Light cannot express state as luminance, so running,
   * error and warning take a body wash of `--aw-node-wash` (6% in light, 0% in
   * dark, so one class string serves both themes). Success settles to neutral
   * in both themes.
   */
  readonly surface: string;
}
