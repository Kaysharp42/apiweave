import type { WorkflowDiagnostic } from "@shared/types/WorkflowDiagnostic";

/**
 * Why a run was blocked, one short message per problem, each for its own
 * toast. Steps that need review all say the same thing, so they share one that
 * counts them; the canvas marks each. `stepName` names the step a diagnostic
 * is about, when there is one.
 */
export function runBlockedMessages(
  blocking: readonly WorkflowDiagnostic[],
  stepName: (diagnostic: WorkflowDiagnostic) => string | undefined,
): string[] {
  const others = blocking.filter((d) => d.code !== "browser_needs_review");
  const needReview = blocking.length - others.length;
  const problems: string[] = [];
  if (needReview === 1) problems.push("1 step needs review. Repair or delete it before running.");
  if (needReview > 1) problems.push(`${needReview} steps need review. Repair or delete them before running.`);
  for (const diagnostic of others) {
    const name = stepName(diagnostic);
    problems.push(name === undefined ? diagnostic.message : `${name}: ${diagnostic.message}`);
  }
  return problems.map((problem) => `Run blocked: ${problem}`);
}
