import { forwardRef } from "react";
import type { BadgeProps } from "../../types";

/**
 * A badge is a small flat chip (DESIGN.md §5): 3px radius, 11px semibold,
 * tabular figures, no border and no uppercase. Neutral badges sit on a faint
 * tint; a status badge washes in its own hue and writes in it. That pair is
 * text, so each status token is dark/light enough to clear 4.5:1 on a 10% wash
 * of itself over every surface in every theme
 * (`styles/__tests__/theme-contrast.test.ts`, "status ink on its own tint").
 */
const VARIANT_CLASS: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-surface-hover text-text-primary",
  secondary: "bg-surface-hover text-text-secondary",
  outline: "text-text-secondary ring-1 ring-border ring-inset",
  ghost: "text-text-secondary",
  primary: "bg-(--aw-primary)/15 text-(--aw-primary)",
  success: "bg-status-success/10 text-status-success",
  error: "bg-status-error/10 text-status-error",
  warning: "bg-status-warning/10 text-status-warning",
  running: "bg-status-running/10 text-status-running",
  info: "bg-status-info/10 text-status-info",
};

/** 16 / 20 / 22 / 24px tall. */
const SIZE_CLASS: Record<NonNullable<BadgeProps["size"]>, string> = {
  xs: "h-4 px-1 text-2xs",
  sm: "h-5 px-1.5 text-2xs",
  md: "h-5.5 px-2 text-2xs",
  lg: "h-6 px-2 text-xs",
};

// Forwards its ref so a Tooltip (which positions against its child) can wrap it.
export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { children, variant = "default", size = "md", className = "", ...rest },
  ref,
) {
  return (
    <span
      ref={ref}
      className={[
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-(--aw-radius-sm) font-semibold leading-none tabular-nums",
        VARIANT_CLASS[variant],
        SIZE_CLASS[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </span>
  );
});
