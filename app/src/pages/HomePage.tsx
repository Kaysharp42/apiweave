import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import {
  ArrowUpDown,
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
import { Tooltip } from "../components/atoms/Tooltip";
import { TruncatedText } from "../components/atoms/TruncatedText";
import ButtonSelect from "../components/ButtonSelect";
import { PanelTabs } from "../components/molecules/PanelTabs";
import { Card } from "../components/molecules/Card";
import { Notice } from "../components/molecules/Notice";
import { EmptyState } from "../components/molecules/EmptyState";
import { SearchInput } from "../components/molecules/SearchInput";
import { Segmented } from "../components/molecules/Segmented";
import { ShortcutHints } from "../components/molecules/ShortcutHints";
import { ReleaseInstalledNotice } from "../components/molecules/ReleaseInstalledNotice";
import { HomeWelcome } from "../components/organisms/HomeWelcome";
import { RunOperationsTable } from "../components/organisms/RunOperationsTable";
import { ResponseTimeCheckDialog } from "../components/organisms/ResponseTimeCheckDialog";
import { RunOverviewTable } from "../components/organisms/RunOverviewTable";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { useOpenTutorials } from "../hooks/useOpenTutorials";
import { useOpenWorkflowRun } from "../hooks/useOpenWorkflowRun";
import { useRunOperations } from "../hooks/useRunOperations";
import { useRunOverview } from "../hooks/useRunOverview";
import { useScopeContext } from "../hooks/useScopeContext";
import useKeyboardShortcuts from "../hooks/useKeyboardShortcuts";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useOnboardingStore from "../stores/OnboardingStore";
import useRunOverviewPrefsStore from "../stores/RunOverviewPrefsStore";
import useTutorialStore from "../stores/TutorialStore";
import useWorkspaceDialogsStore from "../stores/WorkspaceDialogsStore";
import { projectPagePath } from "../utils/projectPagePath";
import { filterRunOverview, runOverviewFilterCounts, sortRunOverview } from "../utils/runOverviewFilter";
import { filterRunOperations, runOperationsFilterCounts } from "../utils/runOperationText";
import { describeRunOverview } from "../utils/runOverviewText";
import type { RunOperation } from "@shared/types/RunOperation";
import type {
  RunOperationsFilter,
  RunOverviewFilter,
  RunOverviewHeadline,
  RunOverviewSort,
  RunOverviewTab,
  SegmentedOption,
  SelectOption,
} from "../types";

/** The environment picker's value for "every environment"; the overview's `environmentId: null`. */
const ALL_ENVIRONMENTS = "__all__";

const TABS = [
  { key: "workflows", label: "By workflow" },
  { key: "operations", label: "By API call" },
];

const SORT_OPTIONS: SelectOption[] = [
  { value: "latest", label: "Latest run" },
  { value: "name", label: "Name" },
  { value: "slowestChange", label: "Slowest change" },
  { value: "failingFirst", label: "Failing first" },
];

/** The option's count is part of its label, so a reader hears "Failing 2"; zero is left off. */
function filterOptionLabel(label: string, count: number): string {
  return count > 0 ? `${label} ${count}` : label;
}

const HEADLINE_ICON: Record<RunOverviewHeadline["tone"], React.ReactNode> = {
  failing: <CircleX aria-hidden="true" className="mt-1.5 h-5 w-5 text-status-error" />,
  passing: <CircleCheck aria-hidden="true" className="mt-1.5 h-5 w-5 text-status-success" />,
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
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.workspaceId ?? "";
  // Keyed, so the environment choice and the searches never carry over to another workspace.
  return <HomeContent key={workspaceId} workspaceId={workspaceId} />;
}

function HomeContent({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { currentWorkspace } = useWorkspace();
  const { workspaceSlug } = useScopeContext();
  const environments = useEnvironmentStore((state) => state.environments);
  // undefined: the default environment the overview picks; null: all of them.
  const [environmentChoice, setEnvironmentChoice] = useState<string | null | undefined>(undefined);
  const { overview, isLoading, error, reload } = useRunOverview(workspaceId, environmentChoice);
  const filter = useRunOverviewPrefsStore((state) => state.byWorkspace[workspaceId]?.filter ?? "all");
  const sort = useRunOverviewPrefsStore((state) => state.byWorkspace[workspaceId]?.sort ?? "latest");
  const tab = useRunOverviewPrefsStore((state) => state.byWorkspace[workspaceId]?.tab ?? "workflows");
  const operationsFilter = useRunOverviewPrefsStore((state) => state.byWorkspace[workspaceId]?.operationsFilter ?? "all");
  const setTab = useRunOverviewPrefsStore((state) => state.setTab);
  const setOperationsFilter = useRunOverviewPrefsStore((state) => state.setOperationsFilter);
  const setFilter = useRunOverviewPrefsStore((state) => state.setFilter);
  const setSort = useRunOverviewPrefsStore((state) => state.setSort);
  // Each tab keeps its own query, and neither is persisted.
  const [workflowQuery, setWorkflowQuery] = useState("");
  const [operationsQuery, setOperationsQuery] = useState("");
  const [checkOperation, setCheckOperation] = useState<RunOperation | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The tabs, or the empty card's actions: whichever sits under the upgrade notice.
  const belowNoticeRef = useRef<HTMLDivElement>(null);
  const activeQuery = tab === "workflows" ? workflowQuery : operationsQuery;
  const setActiveQuery = (value: string) => {
    if (tab === "workflows") setWorkflowQuery(value);
    else setOperationsQuery(value);
  };
  // The search box exists only once there are workflows; until then `/` is not Home's to consume.
  const hasWorkflows = overview?.groups.some((group) => group.workflows.length > 0) ?? false;
  useKeyboardShortcuts(hasWorkflows ? { onFocusSearch: () => searchRef.current?.focus() } : {});
  const setupPending = useOnboardingStore((state) => state.onboarding?.setupPending ?? false);
  const finishSetup = useOnboardingStore((state) => state.finishSetup);
  const [setupSkipped, setSetupSkipped] = useState(false);
  // A first workflow ends the setup offer: from here on Home is the runs table.
  const outgrewSetup = setupPending && hasWorkflows && !isLoading && error === null;
  useEffect(() => {
    if (outgrewSetup) void finishSetup();
  }, [outgrewSetup, finishSetup]);
  const operationsState = useRunOperations(workspaceId, overview?.environmentId ?? null, tab === "operations" && overview !== null);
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
  const environmentWhere = environmentName(selected);
  const headline = overview === null ? null : describeRunOverview(overview, environmentWhere ?? undefined);

  const counts = useMemo(
    () => (overview === null ? { all: 0, failing: 0, slower: 0 } : runOverviewFilterCounts(overview)),
    [overview],
  );
  const visibleOverview = useMemo(
    () => (overview === null ? null : sortRunOverview(filterRunOverview(overview, filter, workflowQuery), sort)),
    [overview, filter, sort, workflowQuery],
  );

  const environmentOptions = [
    { value: ALL_ENVIRONMENTS, label: "All environments" },
    ...environments.map((environment) => ({ value: environment.environmentId, label: environment.name })),
  ];

  // The title row carries the ways in and the one filter. The other ways in are
  // quiet ghost buttons ahead of the picker, so New workflow stays the one primary
  // action. With no workflows the empty-state card offers them instead.
  const titleActions = (withWorkflowActions: boolean) => (
    <div className="flex items-center gap-2">
      {withWorkflowActions && (
        <>
          <div className="flex items-center gap-1">{otherWaysIn("ghost", true)}</div>
          <span aria-hidden="true" className="h-5 w-px bg-border" />
        </>
      )}
      {environments.length > 0 && (
        <ButtonSelect
          options={environmentOptions}
          value={selected ?? ALL_ENVIRONMENTS}
          onChange={(value) => setEnvironmentChoice(value === ALL_ENVIRONMENTS ? null : value)}
          label="Environment"
          containerClass="w-44"
        />
      )}
      {withWorkflowActions && newWorkflowButton("primary")}
    </div>
  );

  const newWorkflowButton = (variant: "primary" | "secondary", autoFocus = false) => (
    <Button variant={variant} autoFocus={autoFocus} icon={<Plus className="h-4 w-4" />} onClick={showNewWorkflowPrompt}>
      New workflow
    </Button>
  );

  // Icon-only until the column is wide enough to carry the headline beside the labels.
  const otherWaysIn = (variant: "ghost" | "secondary", iconOnlyWhenNarrow = false) => {
    const label = (text: string) => (iconOnlyWhenNarrow ? <span className="hidden @4xl:inline">{text}</span> : text);
    const quiet = (name: string, button: ReactElement) =>
      iconOnlyWhenNarrow ? <Tooltip content={name}>{button}</Tooltip> : button;
    return (
      <>
        {quiet(
          tutorialsLabel,
          <Button variant={variant} size="sm" aria-label={tutorialsLabel} icon={<BookOpen className="h-4 w-4" />} onClick={openTutorials}>
            {label(tutorialsLabel)}
          </Button>,
        )}
        {quiet(
          "Open from git…",
          <Button variant={variant} size="sm" aria-label="Open from git…" icon={<GitBranch className="h-4 w-4" />} onClick={showOpenFromGit}>
            {label("Open from git…")}
          </Button>,
        )}
      </>
    );
  };

  /** Key hints, right-aligned; they wrap rather than overflow. */
  const footer = (withSearch = false) => (
    <div className="mt-4 flex justify-end">
      <ShortcutHints withSearch={withSearch} />
    </div>
  );

  // Home shows only this workspace's runs; the head names it so that is never a guess.
  const head = (
    <>
      <TruncatedText className="min-w-0 text-xs text-text-secondary">{currentWorkspace?.name ?? "Workspace"}</TruncatedText>
      <span aria-hidden="true" className="text-text-muted">›</span>
      <span className="text-xs font-medium text-text-primary">Home</span>
    </>
  );

  if (isLoading && overview === null) {
    return (
      <PageColumn head={head} fill>
        <div className="@container"><PageTitle title="Loading runs" actions={titleActions(true)} /></div>
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="md" />
        </div>
        <div className="pb-4">{footer()}</div>
      </PageColumn>
    );
  }

  if (overview === null || headline === null) {
    const message = error ?? "Something went wrong reading this workspace's runs.";
    // The title says what happened; the one thing left to do is retry, so it sits under the reason.
    return (
      <PageColumn head={head}>
        <div className="@container">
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
        </div>
        {footer()}
      </PageColumn>
    );
  }

  const noWorkflows = headline.tone === "empty" && overview.groups.every((group) => group.workflows.length === 0);
  // With no workflows, the card below says what to do; the detail would say it twice.
  const subtitle = noWorkflows || headline.detail === "" ? undefined : headline.detail;
  const shownOverview = visibleOverview ?? overview;
  const workflowQueryText = workflowQuery.trim();
  const operationsQueryText = operationsQuery.trim();
  const filteredEmpty = (filter !== "all" || workflowQueryText !== "") && shownOverview.groups.length === 0;
  const environmentSuffix = environmentWhere === null ? "" : ` on ${environmentWhere}`;
  const emptyFilterMessage =
    workflowQueryText === ""
      ? `${filter === "failing" ? "No workflows are failing" : "No workflows are slower"}${environmentSuffix}.`
      : `${filter === "failing" ? "No failing workflows" : filter === "slower" ? "No slower workflows" : "No workflows"} match “${workflowQueryText}”${environmentSuffix}.`;
  const operationCounts = runOperationsFilterCounts(operationsState.operations?.operations ?? []);
  const operationOptions: ReadonlyArray<SegmentedOption<RunOperationsFilter>> = [
    { value: "all", label: filterOptionLabel("All", operationCounts.all) },
    { value: "failing", label: filterOptionLabel("Failing", operationCounts.failing) },
    { value: "slower", label: filterOptionLabel("Slower", operationCounts.slower) },
  ];
  const filterOptions: ReadonlyArray<SegmentedOption<RunOverviewFilter>> = [
    { value: "all", label: filterOptionLabel("All", counts.all) },
    { value: "failing", label: filterOptionLabel("Failing", counts.failing) },
    { value: "slower", label: filterOptionLabel("Slower", counts.slower) },
  ];

  const operationList = operationsState.operations?.operations ?? [];
  const visibleOperations = filterRunOperations(operationList, operationsFilter, operationsQuery);
  const operationEmptyMessage =
    operationsQueryText === ""
      ? `${operationsFilter === "failing" ? "No API calls are failing" : "No API calls are slower"}${environmentSuffix}.`
      : `${operationsFilter === "failing" ? "No failing API calls" : operationsFilter === "slower" ? "No slower API calls" : "No API calls"} match “${operationsQueryText}”${environmentSuffix}.`;
  const operationsPanel = (() => {
    if (operationsState.operations === null) {
      if (operationsState.isLoading) {
        return (
          <Card>
            <div className="flex items-center justify-center py-10">
              <Spinner size="md" />
            </div>
          </Card>
        );
      }
      return (
        <Card>
          <EmptyState
            className="py-10"
            icon={<CircleAlert className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="API calls could not be loaded"
            description={operationsState.error ?? "Something went wrong reading this workspace's API calls."}
            action={
              <Button variant="secondary" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={() => void operationsState.reload()}>
                Try again
              </Button>
            }
          />
        </Card>
      );
    }
    if (operationList.length === 0) {
      return (
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="No API calls have run yet"
            description={`Run a workflow with an HTTP request; its calls line up here with their response times${environmentWhere === null ? "" : ` on ${environmentWhere}`}.`}
          />
        </Card>
      );
    }
    if (visibleOperations.length === 0) {
      return (
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title={operationEmptyMessage}
            description=""
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOperationsFilter(workspaceId, "all");
                  setOperationsQuery("");
                }}
              >
                Show all API calls
              </Button>
            }
          />
        </Card>
      );
    }
    return (
      <Card flush>
        <RunOperationsTable
          key={`${operationsFilter}:${operationsQueryText}`}
          operations={visibleOperations}
          allEnvironments={operationsState.operations.environmentId === null}
          environmentName={environmentName}
          onOpenWorkflow={(workflowId) => void openWorkflowRun(workflowId)}
          onAddCheck={setCheckOperation}
        />
      </Card>
    );
  })();

  const staleNotice = error !== null && (
    <div className="mb-3">
      <Notice
        tone="error"
        title="Runs may be out of date"
        action={
          <Button variant="secondary" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={() => void reload()}>
            Try again
          </Button>
        }
      >
        {error}
      </Notice>
    </div>
  );

  // Skipping hides the welcome at once, whether or not it could be saved.
  if (noWorkflows && setupPending && !setupSkipped) {
    return (
      <PageColumn head={head} size="narrow">
        {staleNotice}
        <HomeWelcome
          onSkip={() => {
            setSetupSkipped(true);
            void finishSetup();
          }}
          actions={
            <>
              <Button variant="secondary" onClick={showOpenFromGit}>Open from git…</Button>
              <Button variant="secondary" onClick={openTutorials}>{tutorialsLabel}</Button>
              <Button variant="primary" onClick={showNewWorkflowPrompt}>New workflow</Button>
            </>
          }
        />
      </PageColumn>
    );
  }

  const content = (
    <PageColumn head={head}>
      <div className="@container">
        <PageTitle
          icon={HEADLINE_ICON[headline.tone]}
          title={headline.title}
          subtitle={subtitle}
          actions={titleActions(!noWorkflows)}
        />
      </div>

      {staleNotice}

      <ReleaseInstalledNotice
        onDismiss={() => {
          const below = belowNoticeRef.current;
          (below?.querySelector<HTMLElement>('[aria-selected="true"]') ?? below?.querySelector("button"))?.focus();
        }}
      />

      {!noWorkflows && (
        // The view switch on the left; what narrows and orders the view, on the right.
        <div ref={belowNoticeRef} className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <PanelTabs
            tabs={TABS}
            activeTab={tab}
            onTabChange={(key) => setTab(workspaceId, key as RunOverviewTab)}
            textOnly
            ariaLabel="Group runs"
          />
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44 shrink-0">
              <SearchInput
                inputRef={searchRef}
                value={activeQuery}
                onChange={setActiveQuery}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setActiveQuery("");
                    event.currentTarget.blur();
                  }
                }}
                placeholder={tab === "workflows" ? "Find a workflow" : "Find an API call"}
                aria-label={tab === "workflows" ? "Find a workflow" : "Find an API call"}
                size="sm"
              />
            </div>
            {tab === "workflows" ? (
              <>
                <Segmented<RunOverviewFilter>
                  options={filterOptions}
                  value={filter}
                  onChange={(value) => setFilter(workspaceId, value)}
                  ariaLabel="Filter workflows"
                />
                <ButtonSelect
                  options={SORT_OPTIONS}
                  value={sort}
                  onChange={(value) => setSort(workspaceId, value as RunOverviewSort)}
                  label="Sort"
                  icon={<ArrowUpDown className="h-4 w-4" />}
                  containerClass="w-44"
                />
              </>
            ) : (
              <Segmented<RunOperationsFilter>
                options={operationOptions}
                value={operationsFilter}
                onChange={(value) => setOperationsFilter(workspaceId, value)}
                ariaLabel="Filter API calls"
              />
            )}
          </div>
        </div>
      )}

      {noWorkflows ? (
        <Card>
          <EmptyState
            className="py-10"
            icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
            title="No workflows yet"
            description="Create a workflow and run it; its runs line up here, newest first."
            action={
              <div ref={belowNoticeRef} className="flex flex-wrap items-center justify-center gap-2">
                {/* Skipping setup removes the button that was pressed; focus lands here. */}
                {newWorkflowButton("primary", setupSkipped)}
                {otherWaysIn("secondary")}
              </div>
            }
          />
        </Card>
      ) : tab === "operations" ? (
        <div role="tabpanel" aria-label="By API call">
          {operationsPanel}
        </div>
      ) : (
        <div role="tabpanel" aria-label="By workflow">
          {filteredEmpty && (
            <Card>
              <EmptyState
                className="py-10"
                icon={<History className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
                title={emptyFilterMessage}
                description=""
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setFilter(workspaceId, "all");
                      setWorkflowQuery("");
                    }}
                  >
                    Show all workflows
                  </Button>
                }
              />
            </Card>
          )}
          {/* Hidden, not unmounted, while nothing matches: clearing the query brings back the workflows that were open. */}
          <div hidden={filteredEmpty}>
            <Card flush>
              <RunOverviewTable
                overview={shownOverview}
                filter={filter}
                query={workflowQueryText}
                sort={sort}
                environmentName={environmentName}
                onOpenRun={(workflowId, runId) => void openWorkflowRun(workflowId, runId)}
                onOpenWorkflow={(workflowId) => void openWorkflowRun(workflowId)}
                onOpenProject={(projectId) => {
                  if (workspaceSlug) navigate(projectPagePath(workspaceSlug, projectId));
                }}
              />
            </Card>
          </div>
        </div>
      )}
      {footer(!noWorkflows)}
    </PageColumn>
  );

  return (
    <>
      {content}
      {checkOperation !== null && (
        <ResponseTimeCheckDialog
          operation={checkOperation}
          workspaceId={workspaceId}
          environmentName={environmentName(checkOperation.environmentId)}
          onClose={() => setCheckOperation(null)}
        />
      )}
    </>
  );
}
