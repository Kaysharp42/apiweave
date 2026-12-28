import { getSidebarItemLabel } from "./sidebarItemLabel";
import type { ScopedEnvironment } from "../types/ScopedEnvironment";
import type { WorkflowListItem } from "../types/WorkflowListItem";
import type { WorkflowRowLabels } from "../types/WorkflowRowLabels";
import { pageStorage } from "./pageStorage";

/**
 * The two labels a sidebar workflow row shows.
 *
 * Pulled out of `WorkflowItem` because resolving them is a chain of
 * "present or not" decisions that say nothing about how the row renders, and
 * leaving them inline put the component over the cognitive-complexity budget.
 *
 * The selected environment is read from `localStorage`, not from
 * `workflow.selectedEnvironmentId` — the canvas has always written the user's
 * per-workflow pick there, and this row reflects what the canvas will use.
 */
export function workflowRowLabels(
  workflow: Pick<WorkflowListItem, "workflowId" | "name">,
  environments: readonly ScopedEnvironment[],
): WorkflowRowLabels {
  const environmentId = pageStorage.getItem(
    `selectedEnvironment_${workflow.workflowId}`,
  );
  const environmentName = environmentId
    ? environments.find((env) => env.environmentId === environmentId)?.name
    : undefined;

  return {
    name: getSidebarItemLabel(workflow.name, "Untitled workflow"),
    environment: environmentName
      ? getSidebarItemLabel(environmentName, "Environment")
      : null,
  };
}
