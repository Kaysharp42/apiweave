import { Inbox } from "lucide-react";
import type { EmptyStateProps } from "../../types";

/**
 * An empty space says why it is empty and what fills it (DESIGN.md §5): a
 * quiet glyph, a 15px headline, at most a 52-character line, one action.
 */
export function EmptyState({
  icon,
  title = "Nothing here yet",
  description,
  action,
  className = "",
}: EmptyStateProps) {
  const defaultIcon = (
    <Inbox className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
  );

  return (
    <div
      className={[
        "flex flex-col items-center justify-center gap-2 px-6 py-10 text-center",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-center justify-center">
        {icon ?? defaultIcon}
      </div>
      <h3 className="text-heading font-semibold text-text-primary">
        {title}
      </h3>
      {description && (
        <p className="max-w-[52ch] text-body text-pretty text-text-secondary">
          {description}
        </p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
