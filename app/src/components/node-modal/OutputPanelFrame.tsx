import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import { EmptyState } from "../molecules/EmptyState";
import { StatusBadge } from "../molecules/StatusBadge";
import type { StatusBadgeProps } from "../../types";

/** The response pane's chrome: a titled header with the run status, then the body or an empty state. */
export function OutputPanelFrame({
  title,
  status,
  wrapHeader = false,
  empty,
  children,
}: {
  title: string;
  status: StatusBadgeProps["status"];
  /** Let the header wrap when the pane is narrow. */
  wrapHeader?: boolean;
  /** What to say when there is nothing to show; null shows `children`. */
  empty: { title: string; description: string } | null;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div
        className={`flex shrink-0 ${wrapHeader ? "flex-wrap " : ""}items-center justify-between gap-2 border-b border-border px-4 py-3`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-text-primary">{title}</h3>
        </div>
        <StatusBadge status={status} size="sm" />
      </div>

      {empty === null ? (
        children
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <EmptyState
            icon={
              <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
            }
            title={empty.title}
            description={empty.description}
            className="min-h-40 py-8"
          />
        </div>
      )}
    </div>
  );
}
