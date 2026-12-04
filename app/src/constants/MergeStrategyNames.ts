import type { NodeModalMergeStrategy } from "../types/NodeModalMergeStrategy";

/**
 * How each merge strategy is named to the user.
 *
 * The node editor's kind badge and the Strategy picker both read this map, so
 * the name the badge shows is always the name of the option that is selected.
 */
export const MERGE_STRATEGY_NAMES: Record<NodeModalMergeStrategy, string> = {
  all: "Wait for all",
  any: "Wait for any",
  first: "First completes",
  conditional: "Conditional",
};
