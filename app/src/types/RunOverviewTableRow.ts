import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";

/** One line of Home's run table as it is drawn: a project, one of its workflows, or the note that it has none. */
export type RunOverviewTableRow =
  | { readonly kind: "group"; readonly group: RunOverviewGroup; readonly open: boolean }
  | { readonly kind: "workflow"; readonly workflow: RunOverviewWorkflow; readonly group: RunOverviewGroup }
  | { readonly kind: "empty"; readonly group: RunOverviewGroup };
