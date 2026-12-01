import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ReportFormat } from "@shared/types/ReportFormat";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useMissingRunInputsStore from "../stores/MissingRunInputsStore";
import { apiweave, onProjectRunChanged } from "../utils/apiweaveClient";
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
  const environments = useEnvironmentStore((state) => state.environments);
  const loadedWorkspaceId = useEnvironmentStore(
    (state) => state.loadedWorkspaceId,
  );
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

  useEffect(() => {
    if (workspaceId !== "" && loadedWorkspaceId !== workspaceId) {
      void useEnvironmentStore.getState().fetchEnvironments(workspaceId);
    }
  }, [loadedWorkspaceId, workspaceId]);

  // The workspace default environment, until the user picks one.
  const chosenEnvironmentId =
    environmentId ??
    environments.find((environment) => environment.isDefault)?.environmentId ??
    NO_ENVIRONMENT;

  useEffect(() => {
    if (workspaceId === "" || projectId === "") return;
    let current = true;
    apiweave.projects.listRuns(workspaceId, projectId).then(
      ({ items }) => {
        if (current) setRuns([...items]);
      },
      () => {
        if (current) setRuns([]);
      },
    );
    return () => {
      current = false;
    };
  }, [workspaceId, projectId]);

  useEffect(
    () =>
      onProjectRunChanged((run) => {
        if (run.projectId === projectId) setRuns((prev) => upsert(prev, run));
      }),
    [projectId],
  );

  const selected =
    runs.find((run) => run.projectRunId === selectedRunId) ?? runs[0] ?? null;
  const isRunning = runs.some((run) => run.status === "running");

  const startRun = async (): Promise<void> => {
    if (isStarting || isRunning || workspaceId === "" || projectId === "") {
      return;
    }
    const start = ++latestStart.current;
    setIsStarting(true);
    try {
      const run = await apiweave.projects.run(
        workspaceId,
        projectId,
        chosenEnvironmentId === NO_ENVIRONMENT ? null : chosenEnvironmentId,
      );
      if (run.projectId !== currentProjectId.current) return;
      // The reply is the record as first created; a pushed change for it may
      // already have landed and is always at least as new, so never replace one.
      setRuns((prev) =>
        prev.some((existing) => existing.projectRunId === run.projectRunId)
          ? prev
          : [run, ...prev],
      );
      setSelectedRunId(run.projectRunId);
    } catch (error: unknown) {
      // The project changed while this start was in flight. Its refusal is
      // about the project the user left: it must not toast or open the
      // missing-inputs dialog on the page now shown.
      if (start !== latestStart.current) return;
      // Refused for values that are not set: show what each workflow lacks.
      const refused = refusedRunInputs(error);
      if (refused !== null) {
        useMissingRunInputsStore.getState().show(refused, null);
        return;
      }
      toast.error(errorMessage(error, "Failed to start the project run"));
    } finally {
      // A later start may be in flight: only it may clear the flag.
      if (start === latestStart.current) setIsStarting(false);
    }
  };

  const cancelRun = async (projectRunId: string): Promise<void> => {
    try {
      await apiweave.projects.cancelRun(workspaceId, projectRunId);
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Failed to cancel the project run"));
    }
  };

  const exportReport = async (
    projectRunId: string,
    format: ReportFormat,
  ): Promise<void> => {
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
  };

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
    startRun,
    cancelRun,
    exportReport,
    environmentName,
  };
}
