import { GitBranch } from "lucide-react";
import { useLocation } from "react-router";
import { Spinner } from "../components/atoms/Spinner";
import { SettingsReturnLink } from "../components/molecules/SettingsReturnLink";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { VersionHistoryPanel } from "../components/organisms/VersionHistoryPanel";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { routeRepositoryDraft } from "../types";

function HistoryTitle({
  workspaceName,
}: {
  workspaceName: string | undefined;
}) {
  return (
    <PageTitle
      icon={
        <GitBranch className="h-5 w-5 text-text-secondary" aria-hidden="true" />
      }
      title="Version history (git)"
      subtitle={workspaceName ?? "This workspace's history in git"}
    />
  );
}

/** Workspace settings > Version history: the workspace's git history. */
export function WorkspaceVersionHistoryPage() {
  const { currentWorkspace, isLoading } = useWorkspace();
  // Create workspace hands on the repository its sync was going to make, when it stopped.
  const handedOn = routeRepositoryDraft(useLocation().state);

  return (
    <PageColumn size="narrow" head={<SettingsReturnLink />}>
      <HistoryTitle workspaceName={currentWorkspace?.name} />
      {isLoading || currentWorkspace === null ? (
        <Spinner size="lg" />
      ) : (
        <VersionHistoryPanel
          workspaceId={currentWorkspace.workspaceId}
          workspaceSlug={currentWorkspace.slug}
          handedOn={handedOn}
        />
      )}
    </PageColumn>
  );
}
