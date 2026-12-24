import { isDeepStrictEqual } from "node:util"
import type { BranchReviewSecret } from "@shared/types/BranchReviewSecret"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowRevision } from "@shared/types/WorkflowRevision"
import { extractSecretRefsFromString } from "../services/secret_utils"

/** The secrets the files at `changed` ask for that have no value here, or that no file of the main branch asks for. */
export function reviewSecrets(
  changed: readonly string[],
  tree: ReadonlyMap<string, string>,
  main: ReadonlyMap<string, string>,
  withValue: ReadonlySet<string>,
): BranchReviewSecret[] {
  const names = (texts: Iterable<string>): Set<string> => new Set([...texts].flatMap((text) => [...extractSecretRefsFromString(text)]))
  const onMain = names(main.values())
  return [...names(changed.map((path) => tree.get(path) ?? ""))]
    .sort((left, right) => left.localeCompare(right))
    .flatMap((name): BranchReviewSecret[] => {
      if (!withValue.has(name)) return [{ name, state: "missing" }]
      return onMain.has(name) ? [] : [{ name, state: "local" }]
    })
}

/** What a run executes, without where the nodes sit on the canvas. */
function executed(content: WorkflowRevision["snapshot"] | Workflow): unknown {
  return JSON.parse(
    JSON.stringify({
      nodes: content.nodes.map(({ position: _position, ...node }) => node),
      edges: content.edges,
      variables: content.variables,
    }),
  )
}

/**
 * Whether a workflow has been edited since a run of revision `ran`. A switch or
 * a sync rewrites records and moves the revision without changing them, so the
 * content decides when the revision''s was kept.
 */
export function editedSinceRun(workflow: Workflow, ran: number | null, contentAt: (rev: number) => WorkflowRevision["snapshot"] | undefined): boolean {
  if (ran === workflow.rev) return false
  const then = ran === null ? undefined : contentAt(ran)
  return then === undefined || !isDeepStrictEqual(executed(then), executed(workflow))
}
