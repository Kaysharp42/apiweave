import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ReportFormat } from "@shared/types/ReportFormat";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useMissingRunInputsStore from "../stores/MissingRunInputsStore";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { useRunWaiting } from "./useRunWaiting";
import { apiweave, onProjectRunChanged, onReconnect } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";
import { refusedRunInputs } from "../utils/refusedRunInputs";
import type { ProjectRunState } from "../types";

/** The picker's value for "run without an environment". */
export const NO_ENVIRONMENT = "";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Newest first; a changed record replaces its old copy in place. */
function upsert(runs: readonly ProjectRun[], run: ProjectRun): ProjectRun[] {
  return runs.some((existing) => existing.projectRunId === run.projectRunId)
    ? runs.map((existing) =>
        existing.projectRunId === run.projectRunId ? run : existing,
      )
    : [run, ...runs];
}

/** The reply is the record as first created; a pushed change for it may already have landed and is always at least as new, so never replace one. */
function addIfAbsent(runs: ProjectRun[], run: ProjectRun): ProjectRun[] {
  return runs.some((existing) => existing.projectRunId === run.projectRunId)
    ? runs
    : [run, ...runs];
}

function canStartProjectRun(
  busy: boolean,
  workspaceId: string,
  projectId: string,
): boolean {
  return !busy && workspaceId !== "" && projectId !== "";
}

function environmentArgument(environmentId: string): string | null {
  return environmentId === NO_ENVIRONMENT ? null : environmentId;
}

/** Refused for values that are not set: show what each workflow lacks. Anything else is a toast. */
function reportStartFailure(error: unknown): void {
  const refused = refusedRunInputs(error);
  if (refused !== null) {
    useMissingRunInputsStore.getState().show(refused, null);
    return;
  }
  toast.error(errorMessage(error, "Failed to start the project run"));
}

async function cancelProjectRun(
  workspaceId: string,
  projectRunId: string,
): Promise<void> {
  try {
    await apiweave.projects.cancelRun(workspaceId, projectRunId);
  } catch (error: unknown) {
    toast.error(errorMessage(error, "Failed to cancel the project run"));
  }
}

async function exportProjectRunReport(
  workspaceId: string,
  projectRunId: string,
  format: ReportFormat,
): Promise<void> {
  try {
    const report = await apiweave.projects.runReport(
      workspaceId,
      projectRunId,
      format,
    );
    downloadReport(`apiweave-project-run-${projectRunId}`, format, report);
  } catch (error: unknown) {
    toast.error(errorMessage(error, "Failed to export the report"));
  }
}

/** The workspace's environments, fetched when the store holds another workspace's. */
function useWorkspaceEnvironments(workspaceId: string) {
  const environments = useEnvironmentStore((state) => state.environments);
  const loadedWorkspaceId = useEnvironmentStore(
    (state) => state.loadedWorkspaceId,
  );
  useEffect(() => {
    if (workspaceId !== "" && loadedWorkspaceId !== workspaceId) {
      void useEnvironmentStore.getState().fetchEnvironments(workspaceId);
    }
  }, [loadedWorkspaceId, workspaceId]);
  return environments;
}

/** The project's earlier runs, and every write of a project run that follows. */
function useProjectRunFeed(
  workspaceId: string,
  projectId: string,
  setRuns: Dispatch<SetStateAction<ProjectRun[]>>,
): void {
  // The runs are the open branch's: a switch, or a new branch, reads them again.
  const branch = useWorkspaceSwitcherStore(
    (state) => state.statuses.get(workspaceId)?.branch,
  );
  useEffect(() => {
    if (workspaceId === "" || projectId === "") return;
    let current = true;
    const read = (failed: () => void) => {
      apiweave.projects.listRuns(workspaceId, projectId).then(
        ({ items }) => {
          if (current) setRuns([...items]);
        },
        () => {
          if (current) failed();
        },
      );
    };
    read(() => setRuns([]));
    // A change sent while the connection was lost is gone. When reading again
    // fails, what is shown stays.
    const unsubscribe = onReconnect(() => read(() => undefined));
    return () => {
      current = false;
      unsubscribe();
    };
  }, [workspaceId, projectId, setRuns, branch]);

  useEffect(
    () =>
      onProjectRunChanged((run) => {
        if (run.projectId === projectId) setRuns((prev) => upsert(prev, run));
      }),
    [projectId, setRuns],
  );
}

/**
 * Run a project's enabled workflows in order against one environment, follow
 * the run live, and keep the earlier project runs for the history.
 *
 * The project page renders the environment picker and Run from this state;
 * `ProjectRunCards` renders the latest run and the history from the same.
 * Every write of a project run arrives through `onProjectRunChanged` —
 * including one an agent started.
 */
export function useProjectRun(
  workspaceId: string,
  projectId: string,
): ProjectRunState {
  const environments = useWorkspaceEnvironments(workspaceId);
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [runs, setRuns] = useState<ProjectRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  // The page outlives a change of project, so this state must not: a new
  // project starts from the default environment with no runs and nothing
  // selected, as the panel that used to remount per project did.
  const scope = `${workspaceId}/${projectId}`;
  const [shownScope, setShownScope] = useState(scope);
  if (shownScope !== scope) {
    setShownScope(scope);
    setEnvironmentId(null);
    setRuns([]);
    setSelectedRunId(null);
    // A start for the project we left must not leave the new one unable to run.
    setIsStarting(false);
  }
  // A reply that lands after the project changed belongs to the old one.
  const currentProjectId = useRef(projectId);
  // Only the latest start may end `isStarting`; a project change retires the
  // start in flight even if the user comes back before its reply lands.
  const latestStart = useRef(0);
  useEffect(() => {
    currentProjectId.current = projectId;
    latestStart.current += 1;
  }, [projectId]);

  // The workspace default environment, until the user picks one.
  const chosenEnvironmentId =
    environmentId ??
    environments.find((environment) => environment.isDefault)?.environmentId ??
    NO_ENVIRONMENT;

  useProjectRunFeed(workspaceId, projectId, setRuns);

  const selected =
    runs.find((run) => run.projectRunId === selectedRunId) ?? runs[0] ?? null;
  const isRunning = runs.some((run) => run.status === "running");
  // The workflows run one after another, so at most one of them waits.
  const runningRunId =
    selected?.status === "running"
      ? (selected.items.find((item) => item.status === "running")?.runId ?? null)
      : null;
  const waitingFor = useRunWaiting(workspaceId || null, runningRunId);

  const startRun = async (): Promise<void> => {
    if (!canStartProjectRun(isStarting || isRunning, workspaceId, projectId)) {
      return;
    }
    const start = ++latestStart.current;
    setIsStarting(true);
    try {
      const run = await apiweave.projects.run(
        workspaceId,
        projectId,
        environmentArgument(chosenEnvironmentId),
      );
      if (run.projectId !== currentProjectId.current) return;
      setRuns((prev) => addIfAbsent(prev, run));
      setSelectedRunId(run.projectRunId);
    } catch (error: unknown) {
      // The project changed while this start was in flight. Its refusal is
      // about the project the user left: it must not toast or open the
      // missing-inputs dialog on the page now shown.
      if (start !== latestStart.current) return;
      reportStartFailure(error);
    } finally {
      // A later start may be in flight: only it may clear the flag.
      if (start === latestStart.current) setIsStarting(false);
    }
  };

  const cancelRun = (projectRunId: string): Promise<void> =>
    cancelProjectRun(workspaceId, projectRunId);

  const exportReport = (
    projectRunId: string,
    format: ReportFormat,
  ): Promise<void> =>
    exportProjectRunReport(workspaceId, projectRunId, format);

  const environmentName = (id: string | null): string =>
    id === null
      ? "No environment"
      : (environments.find((environment) => environment.environmentId === id)
          ?.name ?? "Unknown environment");

  return {
    environments,
    environmentId: chosenEnvironmentId,
    setEnvironmentId,
    runs,
    selected,
    selectRun: setSelectedRunId,
    isStarting,
    isRunning,
    waitingFor,
    startRun,
    cancelRun,
    exportReport,
    environmentName,
  };
}
