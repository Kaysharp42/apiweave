import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import type { RunOverviewFilter } from "../types/RunOverviewFilter";
import type { RunOverviewFilterCounts } from "../types/RunOverviewFilterCounts";
import type { RunOverviewSort } from "../types/RunOverviewSort";
import { isFailing, isSlower } from "./runOverviewText";

/** Whether a workflow belongs in the chosen focus filter. */
export function matchesOverviewFilter(workflow: RunOverviewWorkflow, filter: RunOverviewFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "failing":
      return isFailing(workflow);
    case "slower":
      return isSlower(workflow);
  }
}

/** How many workflows each filter option would show. */
export function runOverviewFilterCounts(overview: RunOverview): RunOverviewFilterCounts {
  const workflows = overview.groups.flatMap((group) => group.workflows);
  return {
    all: workflows.length,
    failing: workflows.filter(isFailing).length,
    slower: workflows.filter(isSlower).length,
  };
}

/**
 * Keeps only matching workflows, and drops groups left with none; group strips
 * stay untouched. A non-empty query also matches names, case-insensitively:
 * a matching project keeps its workflows, and a matching workflow keeps its
 * project.
 */
export function filterRunOverview(overview: RunOverview, filter: RunOverviewFilter, query = ""): RunOverview {
  const needle = query.trim().toLowerCase();
  if (filter === "all" && needle === "") return overview;
  const matchesName = (name: string | null) => name !== null && name.toLowerCase().includes(needle);
  const groups = overview.groups.flatMap((group) => {
    const projectMatches = needle !== "" && matchesName(group.name);
    const workflows = group.workflows.filter(
      (workflow) =>
        matchesOverviewFilter(workflow, filter) &&
        (needle === "" || projectMatches || workflow.name.toLowerCase().includes(needle)),
    );
    if (workflows.length === 0 && !(filter === "all" && projectMatches)) return [];
    return [{ ...group, workflows }];
  });
  return { ...overview, groups };
}

function compareName(a: RunOverviewWorkflow, b: RunOverviewWorkflow): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function latestRunTime(workflow: RunOverviewWorkflow): number | null {
  if (workflow.lastRunAt === null) return null;
  const time = Date.parse(workflow.lastRunAt);
  return Number.isNaN(time) ? null : time;
}

function compareLatestRun(a: RunOverviewWorkflow, b: RunOverviewWorkflow): number {
  const aTime = latestRunTime(a);
  const bTime = latestRunTime(b);
  if (aTime === bTime) return 0;
  if (aTime === null) return 1;
  if (bTime === null) return -1;
  return bTime - aTime;
}

function paceDelta(workflow: RunOverviewWorkflow): number | null {
  const { usualMs, recentMs } = workflow.pace;
  return usualMs === null || recentMs === null ? null : recentMs - usualMs;
}

function compareSlowestChange(a: RunOverviewWorkflow, b: RunOverviewWorkflow): number {
  const aDelta = paceDelta(a);
  const bDelta = paceDelta(b);
  if (aDelta === bDelta) return 0;
  if (aDelta === null) return 1;
  if (bDelta === null) return -1;
  return bDelta - aDelta;
}

function attentionRank(workflow: RunOverviewWorkflow): number {
  if (isFailing(workflow)) return 0;
  if (isSlower(workflow)) return 1;
  return 2;
}

function compareFailingFirst(a: RunOverviewWorkflow, b: RunOverviewWorkflow): number {
  return attentionRank(a) - attentionRank(b) || compareLatestRun(a, b);
}

function workflowComparator(sort: RunOverviewSort): (a: RunOverviewWorkflow, b: RunOverviewWorkflow) => number {
  switch (sort) {
    case "latest":
      return () => 0;
    case "name":
      return compareName;
    case "slowestChange":
      return compareSlowestChange;
    case "failingFirst":
      return compareFailingFirst;
  }
}

/**
 * Orders workflows inside each group and the groups themselves by their
 * best-ranked workflow. "latest" keeps the overview's own latest-run order;
 * empty groups sort last under every other sort.
 */
export function sortRunOverview(overview: RunOverview, sort: RunOverviewSort): RunOverview {
  if (sort === "latest") return overview;
  const compare = workflowComparator(sort);
  const groups = overview.groups
    .map((group) => ({ ...group, workflows: [...group.workflows].sort(compare) }))
    .sort((a, b) => {
      const aBest = a.workflows[0];
      const bBest = b.workflows[0];
      if (aBest === undefined || bBest === undefined) {
        return aBest === bBest ? 0 : aBest === undefined ? 1 : -1;
      }
      return compare(aBest, bBest);
    });
  return { ...overview, groups };
}
