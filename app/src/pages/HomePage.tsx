import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  BookOpen,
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

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {environments.length > 0 && (
        <ButtonSelect
          options={environmentOptions}
          value={selected ?? ALL_ENVIRONMENTS}
          onChange={(value) => setEnvironmentChoice(value === ALL_ENVIRONMENTS ? null : value)}
          label="Environment"
          containerClass="w-56"
        />
      )}
      <Button
        variant="primary"
        icon={<Plus className="h-4 w-4" />}
        onClick={showNewWorkflowPrompt}
      >
        New workflow
      </Button>
      <Button
        variant="secondary"
        icon={<BookOpen className="h-4 w-4" />}
        onClick={openTutorials}
      >
        {tutorialsLabel}
      </Button>
      <Button
        variant="secondary"
        icon={<GitBranch className="h-4 w-4" />}
        onClick={showOpenFromGit}
      >
        Open from git…
      </Button>
    </div>
  );

  const head = <span className="text-xs font-medium text-text-primary">Home</span>;

  if (isLoading && overview === null) {
    return (
      <PageColumn head={head} fill>
        <PageTitle title="Loading runs" actions={actions} />
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="md" />
        </div>
        <ShortcutHints className="py-4" />
      </PageColumn>
    );
  }

  if (overview === null || headline === null) {
    const message = error ?? "Something went wrong reading this workspace's runs.";
    return (
      <PageColumn head={head}>
        <PageTitle
          icon={<History aria-hidden="true" className="mt-1.5 h-5 w-5 text-text-muted" />}
          title="Runs could not be loaded"
          subtitle={message}
          actions={actions}
        />
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="No runs to show"
            description="Use Try again once the problem is fixed."
            action={
              <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => void reload()}>
                Try again
              </Button>
            }
          />
        </Card>
        <ShortcutHints className="mt-4" />
      </PageColumn>
    );
  }

  return (
    <PageColumn head={head}>
      <PageTitle
        icon={HEADLINE_ICON[headline.tone]}
        title={headline.title}
        subtitle={headline.detail === "" ? undefined : headline.detail}
        actions={actions}
      />

      {headline.tone === "empty" && overview.groups.every((group) => group.workflows.length === 0) ? (
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="No workflows yet"
            description="Create a workflow in the sidebar and run it; its runs line up here, newest first."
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
      <ShortcutHints className="mt-4" />
    </PageColumn>
  );
}

export default HomePage;
