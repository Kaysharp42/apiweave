import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { WorkflowNode } from "@shared/types/WorkflowNode";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";
import type { LastPassedVersion } from "../types/LastPassedVersion";
import type { NodeChange } from "../types/NodeChange";

/**
 * The version the last pass before `runId` executed, for comparing with the
 * workflow now. `marks` are oldest first; `currentRev` is the workflow's rev now.
 */
export function lastPassedVersion(
  marks: readonly RunOverviewMark[],
  runId: string,
  revisions: readonly WorkflowRevisionSummary[],
  currentRev: number,
): LastPassedVersion {
  const at = marks.findIndex((mark) => mark.runId === runId);
  const before = at === -1 ? marks : marks.slice(0, at);
  const pass = [...before].reverse().find((mark) => mark.status === "completed");
  if (pass === undefined) return { kind: "none", searched: before.length };
  const rev = pass.workflowRev;
  if (rev === null) return { kind: "unknown", pass };
  if (rev === currentRev) return { kind: "current", pass };
  const exact = revisions.find((revision) => revision.workflowRev === rev);
  if (exact !== undefined) return { kind: "kept", pass, revision: exact, exact: true };
  // A version kept later in the same stretch is the closest the history has.
  const later = revisions
    .filter((revision) => revision.workflowRev > rev && revision.workflowRev < currentRev)
    .sort((left, right) => left.workflowRev - right.workflowRev)[0];
  return later === undefined ? { kind: "lost", pass } : { kind: "kept", pass, revision: later, exact: false };
}

/** A value with every object's keys in sorted order, so equal content serializes the same whatever order it was written in. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonical(entry)]),
  );
}

const same = (left: unknown, right: unknown): boolean => JSON.stringify(canonical(left ?? null)) === JSON.stringify(canonical(right ?? null));

/** The settings of a node that differ: label, type, then each config key. Position is not one: moving a node changes no run. */
function changedFields(before: WorkflowNode, after: WorkflowNode): string[] {
  const fields: string[] = [];
  if (!same(before.label, after.label)) fields.push("label");
  if (before.type !== after.type) fields.push("type");
  const beforeConfig = (before.config ?? {}) as Record<string, unknown>;
  const afterConfig = (after.config ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(beforeConfig), ...Object.keys(afterConfig)])) {
    if (!same(beforeConfig[key], afterConfig[key])) fields.push(key);
  }
  return fields;
}

/** What changed between two versions of a workflow's nodes, in the newer version's order, removals last. */
export function nodeChanges(before: readonly WorkflowNode[], after: readonly WorkflowNode[]): NodeChange[] {
  const earlier = new Map(before.map((node) => [node.nodeId, node]));
  const changes: NodeChange[] = [];
  for (const node of after) {
    const old = earlier.get(node.nodeId);
    earlier.delete(node.nodeId);
    const name = node.label || old?.label || node.nodeId;
    if (old === undefined) {
      changes.push({ nodeId: node.nodeId, name, kind: "added", fields: [] });
      continue;
    }
    const fields = changedFields(old, node);
    if (fields.length > 0) changes.push({ nodeId: node.nodeId, name, kind: "changed", fields });
  }
  for (const node of earlier.values()) {
    changes.push({ nodeId: node.nodeId, name: node.label || node.nodeId, kind: "removed", fields: [] });
  }
  return changes;
}

/** Whether the connections between nodes differ, whatever order they are stored in. */
export function edgesChanged<T extends { readonly edgeId: string }>(before: readonly T[], after: readonly T[]): boolean {
  const sorted = (edges: readonly T[]) => [...edges].sort((left, right) => left.edgeId.localeCompare(right.edgeId));
  return !same(sorted(before), sorted(after));
}
