import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { AssertionItem } from "../types/AssertionItem";

/**
 * The rule evaluations a node's last result carries, if any: an Assertion
 * node's rules, or an HTTP node's `responseSchemas` checks. Read the same way
 * by the node on the canvas and by the node modal.
 */
export function assertionEvaluations(
  result: unknown,
): readonly AssertionEvaluation[] {
  if (typeof result !== "object" || result === null) return [];
  const assertions = (result as { assertions?: unknown }).assertions;
  return Array.isArray(assertions) ? (assertions as AssertionEvaluation[]) : [];
}

/**
 * The evaluations, if they still describe `rules`; otherwise none.
 *
 * A result names its rule by position (`ruleIndex`), and the rules can be
 * edited after the run. Once the count, or any rule's source, path or
 * operator, no longer matches what was evaluated, a position would attach a
 * verdict to a different rule — so the whole result is dropped instead, and the
 * node shows no outcome until the next run. An edit to only the expected value
 * cannot be detected (the evaluation records its type, not the value) and keeps
 * the previous verdict on the same rule.
 */
export function evaluationsForRules(
  evaluations: readonly AssertionEvaluation[],
  rules: readonly AssertionItem[],
): readonly AssertionEvaluation[] {
  if (evaluations.length !== rules.length) return [];
  const current = evaluations.every((evaluation) => {
    const rule = rules[evaluation.ruleIndex];
    return (
      rule !== undefined &&
      rule.source === evaluation.source &&
      rule.path === evaluation.path &&
      rule.operator === evaluation.operator
    );
  });
  return current ? evaluations : [];
}
