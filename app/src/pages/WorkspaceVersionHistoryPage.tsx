import { GitBranch } from "lucide-react";
import { useLocation } from "react-router";
import { Spinner } from "../components/atoms/Spinner";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { VersionHistoryPanel } from "../components/organisms/VersionHistoryPanel";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { routeRepositoryDraft } from "../types";

/** Workspace settings > Version history: the workspace's git history. */
export function WorkspaceVersionHistoryPage() {
  const { currentWorkspace, isLoading } = useWorkspace();
  // Create workspace hands on the repository its sync was going to make, when it stopped.
  const handedOn = routeRepositoryDraft(useLocation().state);

  return (
    <PageColumn>
      <PageTitle
        icon={
          <GitBranch
            className="h-5 w-5 text-text-secondary dark:text-text-secondary-dark"
            aria-hidden="true"
          />
        }
        title="Version history (git)"
        subtitle={currentWorkspace?.name ?? "This workspace's history in git"}
      />
      <div className="max-w-2xl">
        {isLoading || currentWorkspace === null ? (
          <Spinner size="lg" />
        ) : (
          <VersionHistoryPanel
            workspaceId={currentWorkspace.workspaceId}
            workspaceSlug={currentWorkspace.slug}
            handedOn={handedOn}
          />
        )}
      </div>
    </PageColumn>
  );
}
