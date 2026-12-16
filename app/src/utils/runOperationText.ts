import type { RunOperation } from "@shared/types/RunOperation";
import type { RunOperationsFilter } from "../types/RunOperationsFilter";
import type { RunOperationsFilterCounts } from "../types/RunOperationsFilterCounts";
import { formatRunDuration } from "./formatRunTime";
import { slowerText } from "./runOverviewText";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The slowdown in words, "+190ms slower since 14:05"; null when the operation is not slower. */
export function operationSlowerText(operation: RunOperation, now?: Date): string | null {
  return operation.pace.slower ? slowerText(operation.pace, now) : null;
}

/** "3 of 120 calls failed", or "No failures" for one that never did. */
export function operationFailureText(operation: RunOperation): string {
  return operation.failures === 0 ? "No failures" : `${operation.failures} of ${plural(operation.calls, "call", "calls")} failed`;
}

/**
 * What the sparkline draws, for a screen reader: the range of the slot
 * medians and what the page says beside it, and the environment they were
 * measured in when the row has to say so (`where`, "on staging").
 */
export function describeOperationTrend(operation: RunOperation, now?: Date, where?: string): string {
  const { latency, pace } = operation;
  const medians = latency.map((slot) => slot.medianMs);
  const range =
    latency.length === 0
      ? "no response times yet"
      : `median response time in ${plural(latency.length, "3-hour slot", "3-hour slots")} over the last 7 days, newest ${formatRunDuration(medians[medians.length - 1]!)}, from ${formatRunDuration(Math.min(...medians))} to ${formatRunDuration(Math.max(...medians))}`;
  const usual = pace.usualMs === null ? "" : `, usual ${formatRunDuration(pace.usualMs)}`;
  const slower = operationSlowerText(operation, now);
  return `${operation.label}: ${range}${where === undefined ? "" : ` ${where}`}${usual}${slower === null ? "" : `, ${slower.charAt(0).toLowerCase()}${slower.slice(1)}`}`;
}

export function runOperationsFilterCounts(operations: readonly RunOperation[]): RunOperationsFilterCounts {
  return {
    all: operations.length,
    failing: operations.filter((operation) => operation.failures > 0).length,
    slower: operations.filter((operation) => operation.pace.slower).length,
  };
}

/** Applies the focus filter and a case-insensitive search over labels and calling workflows. */
export function filterRunOperations(
  operations: readonly RunOperation[],
  filter: RunOperationsFilter,
  query = "",
): readonly RunOperation[] {
  const needle = query.trim().toLowerCase();
  return operations.filter((operation) => {
    if (filter === "failing" && operation.failures === 0) return false;
    if (filter === "slower" && !operation.pace.slower) return false;
    if (needle === "") return true;
    return (
      operation.label.toLowerCase().includes(needle) ||
      operation.workflows.some((workflow) => workflow.name.toLowerCase().includes(needle))
    );
  });
}
