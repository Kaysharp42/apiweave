import { Layers } from "lucide-react";
import { Spinner } from "../atoms/Spinner";
import { EmptyState } from "../molecules/EmptyState";
import { PageColumn } from "../layout/PageColumn";
import type { WorkspacePageFallbackProps } from "../../types";

/** A workspace settings page before its workspace is ready, or without one. */
export function WorkspacePageFallback({
  header,
  head,
  state,
}: WorkspacePageFallbackProps) {
  return (
    <PageColumn head={head}>
      {header}
      {state === "loading" ? (
        <div className="flex justify-center p-6">
          <Spinner size="lg" />
        </div>
      ) : (
        <EmptyState
          icon={
            <Layers className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
          }
          title="Workspace unavailable"
          description="This workspace could not be resolved. It may not exist, or you may not have access to it."
        />
      )}
    </PageColumn>
  );
}
