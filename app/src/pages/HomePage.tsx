import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  BookOpen,
  CircleAlert,
  CircleCheck,
  CircleX,
  GitBranch,
  History,
  Plus,
  RotateCcw,
} from "lucide-react";
import { Button } from "../components/atoms/Button";
import { Spinner } from "../components/atoms/Spinner";
import ButtonSelect from "../components/ButtonSelect";
import { Card } from "../components/molecules/Card";
import { EmptyState } from "../components/molecules/EmptyState";
import { ShortcutHints } from "../components/molecules/ShortcutHints";
import { RunOverviewTable } from "../components/organisms/RunOverviewTable";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { useOpenTutorials } from "../hooks/useOpenTutorials";
import { useOpenWorkflowRun } from "../hooks/useOpenWorkflowRun";
import { useRunOverview } from "../hooks/useRunOverview";
import { useScopeContext } from "../hooks/useScopeContext";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useTutorialStore from "../stores/TutorialStore";
import useWorkspaceDialogsStore from "../stores/WorkspaceDialogsStore";
import { projectPagePath } from "../utils/projectPagePath";
import { describeRunOverview } from "../utils/runOverviewText";
import type { RunOverviewHeadline } from "../types/RunOverviewHeadline";

/** The environment picker's value for "every environment"; the overview's `environmentId: null`. */
const ALL_ENVIRONMENTS = "__all__";

const HEADLINE_ICON: Record<RunOverviewHeadline["tone"], React.ReactNode> = {
  failing: <CircleX aria-hidden="true" className="mt-1.5 h-5 w-5 text-status-error" />,
  passing: <CircleCheck aria-hidden="true" className="mt-1.5 h-5 w-5 text-text-secondary" />,
  settled: <CircleCheck aria-hidden="true" className="mt-1.5 h-5 w-5 text-text-secondary" />,
  empty: undefined,
};

/**
 * Home: what ran in the workspace and what is failing, latest run first.
 * Route: /:orgSlug/:workspaceSlug/home (and /:workspaceSlug/home).
 *
 * The title is a sentence about the workspace, not a figure. Below it, each
 * project with its workflows and their recent runs; the picker narrows it to
 * one environment, starting on the one with the most runs this week.
 */
export function HomePage() {
  const navigate = useNavigate();
  const { currentWorkspace } = useWorkspace();
  const { workspaceSlug } = useScopeContext();
  const workspaceId = currentWorkspace?.workspaceId ?? "";
  const environments = useEnvironmentStore((state) => state.environments);
  // undefined: the default environment the overview picks; null: all of them.
  const [environmentChoice, setEnvironmentChoice] = useState<string | null | undefined>(undefined);
  const { overview, isLoading, error, reload } = useRunOverview(workspaceId, environmentChoice);
  const openWorkflowRun = useOpenWorkflowRun(workspaceId);
  const showNewWorkflowPrompt = useWorkspaceDialogsStore(
    (state) => state.showNewWorkflowPrompt,
  );
  const showOpenFromGit = useWorkspaceDialogsStore(
    (state) => state.showOpenFromGit,
  );
  const tutorialCompleted = useTutorialStore(
    (state) => state.completedLessonIds.length,
  );
  const tutorialLastLessonId = useTutorialStore((state) => state.lastLessonId);
  const tutorialsLabel =
    tutorialCompleted > 0 || tutorialLastLessonId !== null
      ? "Continue tutorial"
      : "Start tutorial";
  const openTutorials = useOpenTutorials();

  const environmentNames = useMemo(
    () => new Map(environments.map((environment) => [environment.environmentId, environment.name])),
    [environments],
  );
  const environmentName = (environmentId: string | null): string | null =>
    environmentId === null ? null : (environmentNames.get(environmentId) ?? null);

  const selected = environmentChoice === undefined ? (overview?.environmentId ?? null) : environmentChoice;
  const headline = overview === null ? null : describeRunOverview(overview, environmentName(selected) ?? undefined);

  const environmentOptions = [
    { value: ALL_ENVIRONMENTS, label: "All environments" },
    ...environments.map((environment) => ({ value: environment.environmentId, label: environment.name })),
  ];

  // The title carries the one thing you do from here and the one filter; the
  // other ways in sit under the table, so they never compete with the headline.
  const titleActions = (showNewWorkflow: boolean) => (
    <div className="flex items-center gap-2">
      {environments.length > 0 && (
        <ButtonSelect
          options={environmentOptions}
          value={selected ?? ALL_ENVIRONMENTS}
          onChange={(value) => setEnvironmentChoice(value === ALL_ENVIRONMENTS ? null : value)}
          label="Environment"
          containerClass="w-44"
        />
      )}
      {showNewWorkflow && newWorkflowButton("primary")}
    </div>
  );

  const newWorkflowButton = (variant: "primary" | "secondary") => (
    <Button variant={variant} icon={<Plus className="h-4 w-4" />} onClick={showNewWorkflowPrompt}>
      New workflow
    </Button>
  );

  const otherWaysIn = (variant: "ghost" | "secondary") => (
    <>
      <Button variant={variant} size="sm" icon={<BookOpen className="h-4 w-4" />} onClick={openTutorials}>
        {tutorialsLabel}
      </Button>
      <Button variant={variant} size="sm" icon={<GitBranch className="h-4 w-4" />} onClick={showOpenFromGit}>
        Open from git…
      </Button>
    </>
  );

  /** Other ways in on the left, key hints on the right; wraps rather than overflows. */
  const footer = (withOtherWaysIn: boolean) => (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="flex flex-wrap items-center gap-1">{withOtherWaysIn && otherWaysIn("ghost")}</div>
      <ShortcutHints />
    </div>
  );

  // Home shows only this workspace's runs; the head names it so that is never a guess.
  const head = (
    <>
      <span className="min-w-0 truncate text-xs text-text-secondary">{currentWorkspace?.name ?? "Workspace"}</span>
      <span aria-hidden="true" className="text-text-muted">›</span>
      <span className="text-xs font-medium text-text-primary">Home</span>
    </>
  );

  if (isLoading && overview === null) {
    return (
      <PageColumn head={head} fill>
        <PageTitle title="Loading runs" actions={titleActions(true)} />
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="md" />
        </div>
        <div className="pb-4">{footer(true)}</div>
      </PageColumn>
    );
  }

  if (overview === null || headline === null) {
    const message = error ?? "Something went wrong reading this workspace's runs.";
    // The title says what happened; the one thing left to do is retry, so it sits under the reason.
    return (
      <PageColumn head={head}>
        <PageTitle
          icon={<CircleAlert aria-hidden="true" className="mt-1.5 h-5 w-5 text-text-secondary" />}
          title="Runs could not be loaded"
          subtitle={
            <>
              <p>{message}</p>
              <Button variant="secondary" className="mt-3" icon={<RotateCcw className="h-4 w-4" />} onClick={() => void reload()}>
                Try again
              </Button>
            </>
          }
          actions={titleActions(true)}
        />
        {footer(true)}
      </PageColumn>
    );
  }

  const noWorkflows = headline.tone === "empty" && overview.groups.every((group) => group.workflows.length === 0);
  // With no workflows, the card below says what to do; the detail would say it twice.
  const subtitle = noWorkflows || headline.detail === "" ? undefined : headline.detail;

  return (
    <PageColumn head={head}>
      <PageTitle
        icon={HEADLINE_ICON[headline.tone]}
        title={headline.title}
        subtitle={subtitle}
        actions={titleActions(!noWorkflows)}
      />

      {noWorkflows ? (
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="No workflows yet"
            description="Create a workflow and run it; its runs line up here, newest first."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {newWorkflowButton("primary")}
                {otherWaysIn("secondary")}
              </div>
            }
          />
        </Card>
      ) : (
        <Card flush>
          <RunOverviewTable
            overview={overview}
            environmentName={environmentName}
            onOpenRun={(workflowId, runId) => void openWorkflowRun(workflowId, runId)}
            onOpenWorkflow={(workflowId) => void openWorkflowRun(workflowId)}
            onOpenProject={(projectId) => {
              if (workspaceSlug) navigate(projectPagePath(workspaceSlug, projectId));
            }}
          />
        </Card>
      )}
      {footer(!noWorkflows)}
    </PageColumn>
  );
}

export default HomePage;
