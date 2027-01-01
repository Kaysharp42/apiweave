import { describe, expect, it } from "vitest"
import { analyzeWorkflowGraph } from "../workflow_graph_analyzer"
import { leftOutSteps } from "../left_out_steps"
import type { WorkflowEdge } from "../../types/WorkflowEdge"
import type { WorkflowGraphInput } from "../../types/WorkflowGraphInput"
import type { WorkflowNode } from "../../types/WorkflowNode"

const node = (nodeId: string, type: WorkflowNode["type"], label?: string): WorkflowNode =>
  ({ nodeId, type, position: { x: 0, y: 0 }, ...(label === undefined ? {} : { label }) }) as WorkflowNode

const edge = (source: string, target: string, extra: Partial<WorkflowEdge> = {}): WorkflowEdge => ({
  edgeId: `${source}-${target}`,
  source,
  target,
  ...extra,
})

const start = node("start", "start", "Start")
const end = node("end", "end", "End")
const request = (nodeId: string, label: string): WorkflowNode => node(nodeId, "http-request", label)

function input(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowGraphInput {
  return { workflowId: "wf", name: "Garden", nodes, edges }
}

const cases: Array<{
  readonly name: string
  readonly workflow: WorkflowGraphInput
  readonly expected: ReturnType<typeof leftOutSteps>
}> = [
  {
    name: "only Start and End",
    workflow: input([start, end], [edge("start", "end")]),
    expected: { leftOut: [], nothingRuns: false },
  },
  {
    name: "one request beside the line",
    workflow: input(
      [start, end, request("req", "GET request")],
      [edge("start", "end")],
    ),
    expected: { leftOut: [{ id: "req", label: "GET request" }], nothingRuns: true },
  },
  {
    name: "two requests, one connected",
    workflow: input(
      [start, end, request("a", "GET garden"), request("b", "GET seeds")],
      [edge("start", "a"), edge("a", "end")],
    ),
    expected: { leftOut: [{ id: "b", label: "GET seeds" }], nothingRuns: false },
  },
  {
    name: "a branch of an assertion that is not taken is connected, so not left out",
    workflow: input(
      [
        start,
        request("req", "GET request"),
        node("check", "assertion", "Check"),
        end,
        node("end-fail", "end", "End fail"),
      ],
      [
        edge("start", "req"),
        edge("req", "check"),
        edge("check", "end", { sourceHandle: "pass" }),
        edge("check", "end-fail", { sourceHandle: "fail" }),
      ],
    ),
    expected: { leftOut: [], nothingRuns: false },
  },
  {
    name: "a delay and a merge beside the line",
    workflow: input(
      [start, end, node("wait", "delay", "Wait"), node("join", "merge", "Join")],
      [edge("start", "end")],
    ),
    expected: { leftOut: [], nothingRuns: false },
  },
  {
    name: "a note and a frame alone",
    workflow: input(
      [start, end, node("note", "note", "A note"), node("frame", "group", "Frame")],
      [edge("start", "end")],
    ),
    expected: { leftOut: [], nothingRuns: false },
  },
  {
    name: "no Start",
    workflow: input([request("req", "GET request"), end], []),
    expected: { leftOut: [], nothingRuns: false },
  },
]

describe("leftOutSteps", () => {
  it.each(cases)("$name", ({ workflow, expected }) => {
    expect(leftOutSteps(analyzeWorkflowGraph(workflow), workflow.nodes)).toEqual(expected)
  })
})
