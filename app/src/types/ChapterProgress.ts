import type { ChapterCall } from "./ChapterCall";
import type { ChapterStep } from "./ChapterStep";
import type { NodeStatus } from "./NodeStatus";

/** What a folded chapter's card says about its steps. */
export interface ChapterProgress {
  readonly total: number;
  /** Steps that are finished with: passed, failed, skipped, or on a branch the run did not take. */
  readonly done: number;
  readonly status: Extract<NodeStatus, "idle" | "running" | "success" | "error">;
  /** Every step, in the order they run. */
  readonly steps: readonly ChapterStep[];
  /** What the chapter does, each different thing once: its steps without the checks and waits. */
  readonly calls: readonly ChapterCall[];
  readonly failedStep: { readonly id: string; readonly name: string } | null;
}
