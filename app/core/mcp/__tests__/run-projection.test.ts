import { describe, expect, it } from "vitest"
import { projectRunSnapshot } from "../run-projection"

const baseSource = {
  runId: "r1",
  workspaceId: "w1",
  workflowId: "wf1",
  status: "completed",
  startedAt: null,
  completedAt: null,
  duration: null,
  hasError: false,
  nodeStatuses: {
    n1: { status: "running", statusCode: 200 },
    n2: "passed",
  },
  results: [
    { nodeId: "n1", status: "failed", duration: 42, statusCode: 500, expectedStatus: 409 },
    { nodeId: "n3", status: "passed", duration: 1, expectedStatus: [200, 201] },
  ],
}

describe("projectRunSnapshot", () => {
  it("lets a result's status override the node status entry and keeps durationMs null when absent", () => {
    expect(projectRunSnapshot(baseSource, 7)).toEqual({
      runId: "r1",
      workspaceId: "w1",
      workflowId: "wf1",
      status: "completed",
      terminal: true,
      latestSequence: 7,
      startedAt: null,
      completedAt: null,
      durationMs: null,
      hasError: false,
      nodes: {
        n1: { status: "failed", statusCode: 500, durationMs: 42, expectedStatus: 409 },
        n2: { status: "passed" },
        n3: { status: "passed", durationMs: 1, expectedStatus: [200, 201] },
      },
    })
  })

  it("maps terminal for every run status", () => {
    expect(
      ["pending", "running", "completed", "failed", "cancelled", "interrupted"].map((status) => [
        status,
        projectRunSnapshot({ ...baseSource, status })["terminal"],
      ]),
    ).toEqual([
      ["pending", false],
      ["running", false],
      ["completed", true],
      ["failed", true],
      ["cancelled", true],
      ["interrupted", true],
    ])
  })
})
