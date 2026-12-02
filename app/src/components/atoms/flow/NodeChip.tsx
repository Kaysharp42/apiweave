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
  return (
    <span
      className={[
        "inline-flex h-4.5 shrink-0 items-center gap-1 whitespace-nowrap rounded-node-chip px-1.5 text-2xs font-medium leading-none tabular-nums",
        TONE_CLASS[tone],
        mono ? "font-mono" : "font-sans",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...(title && { title })}
    >
      {icon && (
        <span aria-hidden="true" className="flex items-center">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}
