import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { ArrowRight } from "lucide-react";
import type { BranchReview } from "@shared/types/BranchReview";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Button } from "../components/atoms/Button";
import { Spinner } from "../components/atoms/Spinner";
import { Notice } from "../components/molecules/Notice";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { BranchReviewActions } from "../components/organisms/BranchReviewActions";
import { BranchReviewChanges } from "../components/organisms/BranchReviewChanges";
import { BranchReviewChecks } from "../components/organisms/BranchReviewChecks";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import useBranchActionStore, {
  forgetOutcome,
} from "../stores/BranchActionStore";
import { useBranchReview } from "../hooks/useBranchReview";
import { useOpenWorkflowRun } from "../hooks/useOpenWorkflowRun";
import { git } from "../utils/apiweaveClient";
import { settleWorkspaceTabs } from "../utils/confirmCloseWorkspaceTabs";

function changeCount({ changes, files }: BranchReview): string {
  const count = changes.length + files.length;
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

function Review({ status }: { readonly status: WorkspaceGitStatus }) {
  const { workspaceId, branch, baseBranch } = status;
  const navigate = useNavigate();
  const { orgSlug, workspaceSlug } = useParams();
  const [ready, setReady] = useState(false);
  const feed = useBranchReview(workspaceId, ready, status.state === "merging");
  const open = useOpenWorkflowRun(workspaceId);
  const running = useBranchActionStore(
    (state) => state.running[workspaceId] ?? null,
  );
  const last = useBranchActionStore((state) => state.outcomes[workspaceId]);
  const queued = useBranchActionStore((state) => state.queued);
  const run = useBranchActionStore((state) => state.run);

  // What was said here is not said again on the next visit.
  useEffect(() => {
    useBranchActionStore.setState({ reviewing: workspaceId });
    return () => {
      useBranchActionStore.setState({ reviewing: null });
      forgetOutcome(workspaceId);
    };
  }, [workspaceId]);

  // The review reads the database, so unsaved canvas edits are settled first.
  useEffect(() => {
    let live = true;
    void (async () => {
      const edits = await settleWorkspaceTabs(workspaceId, "reviewing");
      if (!live) return;
      if (edits === null) {
        useBranchActionStore.setState({ queued: null });
        navigate(`/${orgSlug}/${workspaceSlug}/workflows`);
        return;
      }
      await edits.discard();
      if (live) setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [workspaceId, navigate, orgSlug, workspaceSlug]);

  const { shown } = feed;
  const fingerprint = shown?.review.fingerprint;
  const outcome = last?.branch === branch ? last : null;

  useEffect(() => {
    if (fingerprint === undefined || queued?.workspaceId !== workspaceId) return;
    useBranchActionStore.setState({ queued: null });
    void run({ kind: queued.kind, workspaceId, branch, baseBranch, fingerprint });
  }, [fingerprint, queued, workspaceId, branch, baseBranch, run]);

  const openWorkflow = (workflowId: string, runId?: string): void =>
    void open(workflowId, runId);

  return (
    <>
      <PageTitle
        title={
          <span className="flex flex-wrap items-center gap-x-3 break-all">
            <span className="text-(--aw-branch-edge)">{branch}</span>
            <ArrowRight className="h-4 w-4 text-text-secondary" aria-label="into" />
            <span>{baseBranch}</span>
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3">
            {shown !== null &&
              changeCount(shown.review)}
            {feed.refreshing && (
              <span className="flex items-center gap-1.5 text-xs">
                <Spinner size="xs" />
                {shown === null ? "Reading this branch…" : "Checking the remote…"}
              </span>
            )}
          </span>
        }
      />
      {feed.error !== null && (
        <div className="mb-4">
          <Notice
            tone="error"
            action={
              <Button variant="secondary" size="xs" onClick={feed.retry}>
                Try again
              </Button>
            }
          >
            {feed.error}
          </Notice>
        </div>
      )}
      {shown !== null && (
        <div className="@container">
          <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_20rem]">
            <BranchReviewChanges
              loaded={shown}
              marks={feed.marks}
              onOpen={openWorkflow}
            />
            <div className="space-y-3">
              <BranchReviewChecks review={shown.review} onOpen={openWorkflow} />
              <BranchReviewActions
                review={shown.review}
                status={status}
                changed={feed.changed}
                running={running}
                outcome={outcome}
                onStart={(kind, identity, deleteBranch) =>
                  void run({
                    kind,
                    workspaceId,
                    branch,
                    baseBranch,
                    fingerprint: shown.review.fingerprint,
                    ...(deleteBranch === undefined ? {} : { deleteBranch }),
                    ...(identity === undefined ? {} : { identity }),
                  })
                }
                onShowChanges={() => {
                  // What was said was about the content just replaced.
                  forgetOutcome(workspaceId);
                  feed.showChanges();
                }}
                onResolve={() => {
                  if (status.state === "merging")
                    useBranchActionStore.setState({ conflict: status });
                }}
                onDelete={() =>
                  useBranchActionStore.setState({
                    deleting: { workspaceId, branch, baseBranch, isOpen: true },
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** What the open branch would bring to the main branch, and the ways to get it there. */
export function BranchReviewPage() {
  const { currentWorkspace } = useWorkspace();
  const { orgSlug, workspaceSlug } = useParams();
  const status = useWorkspaceSwitcherStore((state) =>
    currentWorkspace === null
      ? undefined
      : state.statuses.get(currentWorkspace.workspaceId),
  );

  // Nothing to review without git (the web interface) or on the main branch: a
  // merge ends here too.
  if (
    !git.isAvailable() ||
    (status !== undefined &&
      (!status.tracked || status.branch === status.baseBranch))
  )
    return <Navigate to={`/${orgSlug}/${workspaceSlug}/workflows`} replace />;

  const head = (
    <>
      <span className="truncate text-xs text-text-secondary">
        {currentWorkspace?.name ?? "Workspace"}
      </span>
      <span aria-hidden="true" className="text-text-muted">
        ›
      </span>
      <span className="text-xs font-medium text-text-primary">
        Review and merge
      </span>
    </>
  );

  return (
    <PageColumn head={head}>
      {status === undefined ? (
        <Spinner size="md" />
      ) : (
        <Review key={`${status.workspaceId}:${status.branch}`} status={status} />
      )}
    </PageColumn>
  );
}
