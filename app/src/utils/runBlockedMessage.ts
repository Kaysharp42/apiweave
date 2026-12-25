import type { WorkflowDiagnostic } from "@shared/types/WorkflowDiagnostic";

/** Most problems the toast spells out; the canvas marks every blocking step. */
const MAX_LISTED = 3;

/**
 * Why a run was blocked, short enough for a toast however many steps block it.
 * Steps that need review all say the same thing, so they are counted, not
 * listed. `stepName` names the step a diagnostic is about, when there is one.
 */
export function runBlockedMessage(
  blocking: readonly WorkflowDiagnostic[],
  stepName: (diagnostic: WorkflowDiagnostic) => string | undefined,
): string {
  const others = blocking.filter((d) => d.code !== "browser_needs_review");
  const needReview = blocking.length - others.length;
  const parts: string[] = [];
  if (needReview === 1) parts.push("1 step needs review. Repair or delete it before running.");
  if (needReview > 1) parts.push(`${needReview} steps need review. Repair or delete them before running.`);
  for (const diagnostic of others.slice(0, MAX_LISTED)) {
    const name = stepName(diagnostic);
    parts.push(name === undefined ? diagnostic.message : `${name}: ${diagnostic.message}`);
  }
  const unlisted = others.length - MAX_LISTED;
  if (unlisted > 0) parts.push(`${unlisted} more ${unlisted === 1 ? "problem" : "problems"}`);
  return `Run blocked: ${parts.join(" | ")}`;
}
