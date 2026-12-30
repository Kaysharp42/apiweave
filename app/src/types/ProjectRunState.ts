import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { ScopedEnvironment } from "./ScopedEnvironment";

/**
 * What `useProjectRun` owns for one project: the environment the next run uses,
 * the run list and the one on screen, starting and cancelling, and the report
 * exports. The project page renders the environment picker and Run from it;
 * `ProjectRunCards` renders the latest run and the history from the same state.
 */
export interface ProjectRunState {
  /** The workspace's environments, for the picker and the run's environment name. */
  readonly environments: readonly ScopedEnvironment[];
  /** The environment the next Run uses; `""` is no environment. */
  readonly environmentId: string;
  readonly setEnvironmentId: (environmentId: string) => void;
  /** Newest first. */
  readonly runs: readonly ProjectRun[];
  /** The run whose items are on screen. */
  readonly selected: ProjectRun | null;
  readonly selectRun: (projectRunId: string) => void;
  readonly isStarting: boolean;
  /** Any run of this project is still going: one run at a time per project. */
  readonly isRunning: boolean;
  /** What the running workflow of the run on screen waits for; null when it does not wait. */
  readonly waitingFor: string | null;
  readonly startRun: () => Promise<void>;
  readonly cancelRun: (projectRunId: string) => Promise<void>;
  readonly exportReport: (
    projectRunId: string,
    format: ReportFormat,
  ) => Promise<void>;
  readonly environmentName: (environmentId: string | null) => string;
}
