import { describe, expect, it } from "vitest"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { executedStep } from "../run_film_steps"

describe("executedStep", () => {
  it("cuts a long expected value without leaving half of an emoji", () => {
    const expected = `${"a".repeat(58)}😀bc`
    const node = {
      nodeId: "check",
      type: "assertion",
      label: "Check",
      position: { x: 0, y: 0 },
      config: { assertions: [{ source: "prev", path: "response.body.name", operator: "equals", expectedValue: expected }] },
    } as unknown as WorkflowNode
    const result = {
      nodeId: "check",
      status: "passed",
      duration: 1,
      assertions: [
        {
          ruleIndex: 0,
          source: "prev",
          path: "response.body.name",
          operator: "equals",
          sourceNodeId: "create",
          expectedState: "literal",
          expectedType: "string",
          actualState: "present",
          actualType: "string",
          outcome: "pass",
          reasonCode: "passed",
        },
      ],
    } as unknown as RunResult
    const run = { runId: "run", results: [], nodeStatuses: {} } as unknown as Pick<Run, "runId" | "results" | "nodeStatuses">

    const [check] = executedStep(run, result, node).checks

    expect(check?.text).toContain("…")
    // encodeURIComponent throws on a lone surrogate.
    expect(() => encodeURIComponent(check?.text ?? "")).not.toThrow()
  })
})
