import type { NodeStatus } from "./NodeStatus";

/** What a folded chapter's card says about its steps. */
export interface ChapterProgress {
  readonly total: number;
  /** Steps that are finished with: passed, failed or skipped. */
  readonly done: number;
  readonly status: Extract<NodeStatus, "idle" | "running" | "success" | "error">;
  readonly stepNames: readonly string[];
  readonly failedStep: { readonly id: string; readonly name: string } | null;
}
