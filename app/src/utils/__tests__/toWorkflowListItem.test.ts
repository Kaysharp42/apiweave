import { describe, expect, it } from "vitest";
import type { Workflow } from "../../types/Workflow";
import { toWorkflowListItem } from "../toWorkflowListItem";

function workflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf-1",
    workspaceId: "ws-1",
    name: "Checkout",
    description: null,
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    collectionId: null,
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function node(
  type: string,
  config?: Record<string, unknown>,
): Workflow["nodes"][number] {
  return {
    nodeId: "n",
    type,
    position: { x: 0, y: 0 },
    ...(config !== undefined ? { config } : {}),
  } as unknown as Workflow["nodes"][number];
}

describe("toWorkflowListItem", () => {
  it("projects absent optional fields to null and carries identity and revision", () => {
    expect(toWorkflowListItem(workflow({ description: undefined, collectionId: undefined, selectedEnvironmentId: undefined }))).toEqual({
      workflowId: "wf-1",
      workspaceId: "ws-1",
      name: "Checkout",
      description: null,
      collectionId: null,
      selectedEnvironmentId: null,
      rev: 3,
      nodeCount: 0,
      callTargetIds: [],
    });
  });

  it("counts steps and gathers every targeted Call node, keeping duplicates", () => {
    const item = toWorkflowListItem(
      workflow({
        description: "desc",
        collectionId: "col-1",
        selectedEnvironmentId: "env-1",
        nodes: [
          node("workflow", { targetWorkflowId: "wf-2" }),
          node("http-request"),
          node("workflow", { targetWorkflowId: "wf-3" }),
          node("workflow", { targetWorkflowId: "wf-2" }),
          node("group"),
          node("note"),
        ],
      }),
    );
    expect(item.nodeCount).toBe(4);
    expect(item.callTargetIds).toEqual(["wf-2", "wf-3", "wf-2"]);
    expect(item.description).toBe("desc");
    expect(item.collectionId).toBe("col-1");
    expect(item.selectedEnvironmentId).toBe("env-1");
  });

  it("ignores a call node that never had a target", () => {
    const item = toWorkflowListItem(
      workflow({
        nodes: [
          node("workflow", { targetWorkflowId: null }),
          node("workflow", {}),
          node("workflow"),
        ],
      }),
    );
    expect(item.callTargetIds).toEqual([]);
  });
});
