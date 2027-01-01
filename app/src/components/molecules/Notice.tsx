import { forwardRef } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  XCircle,
  X,
  type LucideIcon,
} from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import type { NoticeProps, NoticeTone } from "../../types";

interface ToneStyle {
  readonly icon: LucideIcon;
  readonly wash: string;
  readonly ink: string;
}

const TONE: Record<NoticeTone, ToneStyle> = {
  error: { icon: XCircle, wash: "bg-status-error/10", ink: "text-status-error" },
  warning: {
    icon: AlertTriangle,
    wash: "bg-status-warning/10",
    ink: "text-status-warning",
  },
  info: { icon: Info, wash: "bg-status-info/10", ink: "text-status-info" },
  success: {
    icon: CheckCircle2,
    wash: "bg-status-success/10",
    ink: "text-status-success",
  },
};

/**
 * An inline message: a tone-washed block with its glyph, an ink body and an
 * optional title in the tone. An error is always an alert; warning, info and
 * success carry no live role unless `live` says the text answers a user
 * action. Success is an outcome the user caused (an import that landed), never
 * decoration.
 */
export const Notice = forwardRef<HTMLDivElement, NoticeProps>(function Notice(
  { tone, title, children, onDismiss, action, live = false, tabIndex },
  ref,
) {
  const { icon: Icon, wash, ink } = TONE[tone];
  const role = tone === "error" ? "alert" : live ? "status" : undefined;

  return (
    <div
      ref={ref}
      tabIndex={tabIndex}
      role={role}
      className={`flex items-start gap-2 rounded-(--aw-radius-md) px-3 py-2 text-body ${wash}`}
    >
      <Icon
        className={`mt-0.5 h-4 w-4 shrink-0 ${ink}`}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 text-text-primary">
        {title !== undefined && (
          <p className={`text-body font-semibold ${ink}`}>{title}</p>
        )}
        <div className="text-body text-text-primary">{children}</div>
      </div>
      {action !== undefined && (
        <div className="shrink-0 self-center">{action}</div>
      )}
      {onDismiss !== undefined && (
        <IconButton size="xs" tooltip="Dismiss" onClick={onDismiss}>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
});
