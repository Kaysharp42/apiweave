import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";

/** One line of Home's run table as it is drawn: a project, one of its workflows, or the note that it has none. */
export type RunOverviewTableRow =
  | { readonly kind: "group"; readonly key: string; readonly group: RunOverviewGroup; readonly open: boolean }
  | { readonly kind: "workflow"; readonly key: string; readonly workflow: RunOverviewWorkflow }
  | { readonly kind: "empty"; readonly key: string };
