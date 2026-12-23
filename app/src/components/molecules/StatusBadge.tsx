import {
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Info,
  MinusCircle,
  type LucideIcon,
} from "lucide-react";
import type { StatusBadgeProps } from "../../types";

/**
 * A status chip — the visible text is the badge's name. Deliberately not a
 * live region: the floating status bar holds the app's only one. Each tone
 * draws its label in its status ink on a 10% wash of that ink; the palette
 * holds the pair at 4.5:1 in every theme (`theme-contrast.test.ts`).
 */
export function StatusBadge({
  status = "idle",
  label,
  size = "sm",
  className = "",
}: StatusBadgeProps) {
  const statusMap: Record<
    string,
    { icon: LucideIcon; text: string; badgeClass: string; iconClass: string }
  > = {
    idle: {
      icon: Clock,
      text: "Idle",
      badgeClass: "bg-surface-hover text-text-secondary",
      iconClass: "text-text-muted",
    },
    running: {
      icon: Loader2,
      text: "Running",
      badgeClass: "bg-status-running/10 text-status-running",
      iconClass: "text-status-running animate-spin motion-reduce:animate-none",
    },
    success: {
      icon: CheckCircle2,
      text: "Success",
      badgeClass: "bg-status-success/10 text-status-success",
      iconClass: "text-status-success",
    },
    error: {
      icon: XCircle,
      text: "Failed",
      badgeClass: "bg-status-error/10 text-status-error",
      iconClass: "text-status-error",
    },
    warning: {
      icon: AlertTriangle,
      text: "Warning",
      badgeClass: "bg-status-warning/10 text-status-warning",
      iconClass: "text-status-warning",
    },
    skipped: {
      // Never a check — a skipped step did not succeed.
      icon: MinusCircle,
      text: "Skipped",
      badgeClass: "bg-surface-hover text-text-secondary",
      iconClass: "text-text-muted",
    },
    info: {
      icon: Info,
      text: "Info",
      badgeClass: "bg-status-info/10 text-status-info",
      iconClass: "text-status-info",
    },
  };

  const config = statusMap[status] ?? statusMap.idle;
  const Icon = config!.icon;
  const text = config!.text;
  const badgeClass = config!.badgeClass;
  const iconClass = config!.iconClass;

  const sizeClass =
    size === "xs"
      ? "h-4.5 px-1.5 text-2xs"
      : size === "sm"
        ? "h-5.5 px-2 text-2xs"
        : "h-6 px-2 text-xs";
  const iconSize =
    size === "xs" ? "w-3 h-3" : size === "sm" ? "w-3 h-3" : "w-4 h-4";
  const displayText = label ?? text;

  return (
    <span
      className={[
        "inline-flex max-w-full items-center gap-1 rounded-(--aw-radius-sm) font-semibold leading-none tabular-nums",
        badgeClass,
        sizeClass,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Icon className={`${iconSize} ${iconClass}`} aria-hidden="true" />
      <span className="truncate">{displayText}</span>
    </span>
  );
}
