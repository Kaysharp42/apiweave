import { isCanvasOnlyNode } from "@shared/graph/frames";
import { nodeKindName } from "../constants/NodeKinds";
import type { CanvasNode } from "../types/CanvasNode";
import type { ChapterProgress } from "../types/ChapterProgress";

/** The card has one line for these, cut with an ellipsis. */
const NAMES_SHOWN = 3;

function stepName(node: CanvasNode): string {
  return node.data.label?.trim() || nodeKindName(node.type ?? "");
}

/** One summary of a chapter's members for its card. */
export function chapterProgress(members: readonly CanvasNode[]): ChapterProgress {
  const steps = members.filter((node) => !isCanvasOnlyNode(node));
  const having = (...statuses: string[]): CanvasNode[] =>
    steps.filter((step) => statuses.includes(step.data.executionStatus ?? ""));
  const failed = having("error")[0];
  const passed = having("success", "warning").length;
  const skipped = having("skipped").length;

  return {
    total: steps.length,
    done: having("success", "warning", "error", "skipped").length,
    // Success needs every step accounted for: between two steps of a live run
    // nothing is running, and the rest has not passed yet.
    status: failed
      ? "error"
      : having("running").length > 0
        ? "running"
        : passed > 0 && passed + skipped === steps.length
          ? "success"
          : "idle",
    stepNames: steps.slice(0, NAMES_SHOWN).map(stepName),
    failedStep: failed ? { id: failed.id, name: stepName(failed) } : null,
  };
}
