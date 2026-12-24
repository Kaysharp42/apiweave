import type { ChapterProgress } from "./ChapterProgress";

export interface WorkflowCanvasNodeData {
  label?: string | null;
  config?: Record<string, unknown>;
  executionStatus?: string;
  executionResult?: unknown;
  executionTimestamp?: number;
  parentNodeId?: string;
  invalid?: boolean;
  /** Set by the Map on a frame it draws: a card when true, an open chapter when false. */
  folded?: boolean;
  /** What a folded chapter's card shows. Drawn only, never saved. */
  chapter?: ChapterProgress;
  schemaRefreshWarning?: {
    text: string;
    sourceUrl: string;
    refreshedAt: string;
    endpointFingerprint: string | null;
  };
  extractors?: Record<string, unknown>;
  [key: string]: unknown;
}
