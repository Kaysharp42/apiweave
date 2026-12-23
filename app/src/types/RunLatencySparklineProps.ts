import type { RunOperationLatencySlot } from "@shared/types/RunOperationLatencySlot";

export interface RunLatencySparklineProps {
  /** Median response time per slot, oldest first. */
  readonly slots: readonly RunOperationLatencySlot[];
  /** The usual time, drawn as a dashed line; null when there is none yet. */
  readonly usualMs: number | null;
  /** Whether the newest slot belongs to a slowdown. */
  readonly slower: boolean;
  /** The accessible name: what the trend says in words. */
  readonly label: string;
}
