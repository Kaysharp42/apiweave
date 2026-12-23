import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";

/** Latest run first; what never ran keeps its place. A stable sort, so equal times and the never-ran keep their order. */
function latestFirst<T extends { readonly lastRunAt: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => {
    if (left.lastRunAt !== null && right.lastRunAt !== null) return right.lastRunAt.localeCompare(left.lastRunAt);
    if (left.lastRunAt !== null) return -1;
    if (right.lastRunAt !== null) return 1;
    return 0;
  });
}

function latest(times: readonly (string | null)[]): string | null {
  return times.reduce<string | null>((best, time) => (time !== null && (best === null || time > best) ? time : best), null);
}

/**
 * Puts a scoped overview's answer into the overview on screen: the workflows
 * it names replace their old selves in place, their projects take its marks and
 * latest project run, and the orders and project times that depend on them are
 * worked out again — the rest of the overview is untouched.
 *
 * Returns null when the two do not line up — a workflow or project the screen
 * does not have, a workflow that moved project, or a requested workflow the
 * answer lacks (deleted) — because then only a full read is right.
 */
export function mergeRunOverview(
  current: RunOverview,
  scoped: RunOverview,
  requestedWorkflowIds: readonly string[],
): RunOverview | null {
  if (current.workspaceId !== scoped.workspaceId || current.environmentId !== scoped.environmentId) return null;
  const answered = new Map<string, RunOverviewWorkflow>();
  for (const group of scoped.groups) {
    for (const workflow of group.workflows) answered.set(workflow.workflowId, workflow);
  }
  if (requestedWorkflowIds.some((workflowId) => !answered.has(workflowId))) return null;

  const scopedGroups = new Map<string | null, RunOverviewGroup>(scoped.groups.map((group) => [group.projectId, group]));
  const currentIds = new Map<string, string | null>();
  for (const group of current.groups) {
    for (const workflow of group.workflows) currentIds.set(workflow.workflowId, group.projectId);
  }
  for (const [projectId, group] of scopedGroups) {
    if (!current.groups.some((candidate) => candidate.projectId === projectId)) return null;
    if (group.workflows.some((workflow) => currentIds.get(workflow.workflowId) !== projectId)) return null;
  }

  const groups = current.groups.map((group): RunOverviewGroup => {
    const fresh = scopedGroups.get(group.projectId);
    if (fresh === undefined) return group;
    const workflows = latestFirst(group.workflows.map((workflow) => answered.get(workflow.workflowId) ?? workflow));
    return {
      ...group,
      marks: fresh.marks,
      latestProjectRun: fresh.latestProjectRun,
      workflows,
      lastRunAt: latest([latest(fresh.marks.map((mark) => mark.at)), ...workflows.map((workflow) => workflow.lastRunAt)]),
    };
  });
  return { ...current, groups: latestFirst(groups) };
}
