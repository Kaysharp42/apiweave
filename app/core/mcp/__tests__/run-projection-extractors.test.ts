import { describe, expect, it } from "vitest"
import type { Run } from "@shared/types/Run"
import { projectRunToolResult } from "../run-projection"

describe("runs_get extractor warnings", () => {
  it("names the variables a passed step found no value for", () => {
    const miss = { producerNodeId: "n1", variableName: "token", path: "response.body.t", matched: false, observedType: null }
    const run: Run = {
      runId: "run_1",
      workspaceId: "ws_1",
      workflowId: "wf_1",
      status: "completed",
      trigger: "manual",
      variables: {},
      nodeStatuses: {},
      results: [{ nodeId: "n1", status: "passed", duration: 1, request: null, response: null, error: null, extractorOutcomes: [miss] }],
      rev: 1,
      createdAt: "2026-07-06T10:00:00.000Z",
      updatedAt: "2026-07-06T10:00:00.000Z",
    }
    expect(projectRunToolResult(run)).toMatchObject({ extractorWarnings: [{ nodeId: "n1", variableNames: ["token"] }] })
  })
})
