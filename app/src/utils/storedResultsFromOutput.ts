import type { StoredResults } from "@shared/analysis/assertion_values";

/**
 * One node's canvas result turned into the stored-run shape `receivedText`
 * reads. The canvas flattens a response into the result and also keeps
 * `response`; the stored run only has `response`.
 */
export function storedResultsFromOutput(
  nodeId: string,
  output: unknown,
): StoredResults {
  const record =
    typeof output === "object" && output !== null
      ? (output as Record<string, unknown>)
      : undefined;
  const response =
    record !== undefined &&
    typeof record["response"] === "object" &&
    record["response"] !== null
      ? record["response"]
      : record;
  return {
    runId: "window",
    nodeStatuses: {},
    results:
      record === undefined
        ? []
        : ([{ nodeId, response }] as StoredResults["results"]),
  };
}
