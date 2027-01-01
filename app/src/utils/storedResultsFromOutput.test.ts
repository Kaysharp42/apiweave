import { describe, expect, it } from "vitest";
import { receivedText } from "@shared/analysis/assertion_values";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { Run } from "@shared/types/Run";
import { storedResultsFromOutput } from "./storedResultsFromOutput";

const rule = {
  ruleIndex: 0,
  source: "prev",
  path: "response.body.name",
  operator: "equals",
  sourceNodeId: "http-1",
  expectedState: "literal",
  expectedType: "string",
  actualState: "present",
  actualType: "string",
  outcome: "fail",
  reasonCode: "comparison-failed",
} as AssertionEvaluation;

const response = { statusCode: 200, headers: {}, body: { name: "Ivy" } };
const stored = {
  runId: "run-1",
  nodeStatuses: {},
  results: [{ nodeId: "http-1", response }],
} as unknown as Pick<Run, "runId" | "results" | "nodeStatuses">;

describe("storedResultsFromOutput", () => {
  it("reads the same value from the canvas form and the stored form", () => {
    const fromStored = receivedText(stored, rule);
    const nested = storedResultsFromOutput("http-1", {
      ...response,
      response,
    });
    const flattened = storedResultsFromOutput("http-1", response);
    expect(receivedText(nested, rule)).toBe(fromStored);
    expect(receivedText(flattened, rule)).toBe(fromStored);
  });
});
