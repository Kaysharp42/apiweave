import type { BranchReviewChange } from "@shared/types/BranchReviewChange";
import type { LoadedBranchReview } from "../types";

const OTHER = [
  ["workflow", "Workflows"],
  ["environment", "Environments"],
  ["preset", "Node presets"],
  ["workspace", "Workspace"],
] as const;

/** The project a change is listed under, or null for none. */
function projectOf(
  change: BranchReviewChange,
  workflows: LoadedBranchReview["workflows"],
): string | null {
  const { kind, recordId } = change;
  if (kind === "project") return recordId;
  if (kind !== "workflow" || recordId === null) return null;
  return workflows.get(recordId)?.collectionId ?? null;
}

/**
 * The changes under their project, each with the project's own change first;
 * then what belongs to none, by kind. A deleted workflow no longer says which
 * project it was in.
 */
export function groupBranchChanges({
  review,
  workflows,
  projects,
}: LoadedBranchReview): readonly {
  readonly title: string;
  /** Under a project's name, where rows differ in kind. */
  readonly project: boolean;
  readonly changes: readonly BranchReviewChange[];
}[] {
  const groups = new Map<
    string,
    { title: string; project: boolean; changes: BranchReviewChange[] }
  >();
  const add = (
    key: string,
    title: string,
    project: boolean,
    change: BranchReviewChange,
  ): void => {
    const group = groups.get(key) ?? { title, project, changes: [] };
    group.changes.push(change);
    groups.set(key, group);
  };
  const names = new Map(projects.map((p) => [p.collectionId, p.name]));
  const rank = (change: BranchReviewChange): number =>
    change.kind === "project" ? 0 : 1;
  const rest: BranchReviewChange[] = [];
  for (const change of [...review.changes].sort((a, b) => rank(a) - rank(b))) {
    const projectId = projectOf(change, workflows);
    if (projectId === null) rest.push(change);
    else add(projectId, names.get(projectId) ?? change.name, true, change);
  }
  for (const [kind, title] of OTHER)
    for (const change of rest)
      if (change.kind === kind) add(kind, title, false, change);
  return [...groups.values()];
}
