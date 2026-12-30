import type { RunIteration } from "@shared/types/RunIteration";
import type { CanvasToolbarRecordProps } from "./CanvasToolbarRecordProps";

export interface CanvasToolbarProps {
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onGroup: () => void;
  onUngroup: () => void;
  canGroup: boolean;
  canUngroup: boolean;
  /** Open the right panel on its Runs tab, list view. */
  onRuns: () => void;
  /** Open the Move to project dialog for the canvas's workflow. */
  onMoveToProject: () => void;
  /** Open the Browser for this workflow dialog. */
  onBrowserSettings: () => void;
  /** Open the workflow's earlier versions. */
  onVersionHistory: () => void;
  onJsonEditor: () => void;
  onImport: () => void;
  onCommandPalette: () => void;
  onRun: () => void;
  /** Run once per row of a picked CSV or JSON data file. */
  onRunWithData?: (file: File) => void;
  /** Open the Load run dialog. */
  onLoad?: () => void;
  onCancel?: () => void;
  /** Rerun the latest failed run's failed steps and what follows them. */
  onRerunFailed?: () => void;
  /** Run from one of the latest failed run's failed steps. */
  onRunFromFailedNode?: (nodeId: string) => void;
  isRunning?: boolean;
  /** What the run on screen waits for, shown under the toolbar; null when it does not wait. */
  waitingFor?: string | null;
  /** The data-driven run iteration on screen, shown beside Run while it runs. */
  iteration?: RunIteration | null;
  environments: Array<{ environmentId: string; name: string }>;
  selectedEnvironment?: string;
  onEnvironmentChange: (value: string) => void;
  /** Open Settings > Environments. */
  onEnvironmentSettings: () => void;
  onRefreshSwagger?: () => void;
  isSwaggerRefreshing?: boolean;
  /** True when the selected environment names an OpenAPI/Swagger document. */
  hasOpenApiSource?: boolean;
  workflowId?: string;
  resumeOptions?: Array<{ nodeId: string; label: string }>;
  isResumeLoading?: boolean;
  /** Record browser steps into this workflow. */
  recording: Omit<CanvasToolbarRecordProps, "showLabel">;
}
