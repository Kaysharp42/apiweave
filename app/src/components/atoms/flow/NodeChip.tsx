import type { NodeChipProps } from "../../../types/NodeChipProps";

/**
 * A flat chip on a node: a type name, a count, a duration, a mapping.
 *
 * Neutral by default — the canvas has no saturated colour at rest — and it
 * takes a status tone only when it reports a run outcome (an assertion's
 * `2/2`, a status code). The tone classes are `Badge`'s own, so the 4.5:1
 * "status ink on its own wash" guard covers them too.
 */

const TONE_CLASS: Record<NonNullable<NodeChipProps["tone"]>, string> = {
  neutral: "bg-surface-hover text-text-secondary",
  success: "bg-status-success/10 text-status-success",
  error: "bg-status-error/10 text-status-error",
  warning: "bg-status-warning/10 text-status-warning",
  running: "bg-status-running/10 text-status-running",
};

export function NodeChip({
  children,
  tone = "neutral",
  icon,
  mono = false,
  title,
  className = "",
}: NodeChipProps) {
  // A truncated chip keeps its full text on hover: a plain-text chip is its
  // own title unless the caller gave a better one.
  const fullTitle =
    title ?? (typeof children === "string" ? children : undefined);

  return (
    <span
      className={[
        // Inline-block rather than inline-flex so the chip itself can
        // ellipsize: a flex container clips its anonymous text instead of
        // setting an ellipsis, and a squeezed header shows "needs se". The
        // fixed 18px line height keeps the 11px text vertically centred.
        "inline-block h-4.5 max-w-full min-w-0 truncate rounded-node-chip px-1.5 align-middle text-2xs font-medium leading-4.5 tabular-nums",
        TONE_CLASS[tone],
        mono ? "font-mono" : "font-sans",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...(fullTitle && { title: fullTitle })}
    >
      {icon && (
        // The full 18px line, top-aligned, with the glyph centred in it by
        // flex: `align-middle` sets it on the x-height and leaves it ~1px low.
        <span
          aria-hidden="true"
          className="mr-1 inline-flex h-4.5 items-center align-top"
        >
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}
