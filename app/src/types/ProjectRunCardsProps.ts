import type { ProjectRunState } from "./ProjectRunState";

/** The project's run cards: the latest run, and the history when there is more than one. */
export interface ProjectRunCardsProps {
  /** The project's run state, from `useProjectRun`. */
  readonly run: ProjectRunState;
  /** Show one workflow's run from a project run (its canvas, History open on that run). */
  readonly onOpenRun: (workflowId: string, runId: string) => void;
  /** Play a finished project run as a video. */
  readonly onWatch: (projectRunId: string) => void;
}
