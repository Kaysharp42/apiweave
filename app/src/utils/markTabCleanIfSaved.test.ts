import { beforeEach, describe, expect, it } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import { canvasToWorkflow, workflowToCanvas } from "../adapters/workflowCanvas";
import useTabStore from "../stores/TabStore";
import { markTabCleanIfSaved } from "./markTabCleanIfSaved";

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    workflowId: "wf1",
    workspaceId: "ws1",
    name: "Orders",
    nodes: [
      {
        nodeId: "n1",
        type: "http-request",
        label: "Create order",
        position: { x: 0, y: 0 },
        config: { method: "POST", url: "https://example.test/orders" },
      },
    ],
    edges: [],
    variables: {},
    selectedEnvironmentId: null,
    tags: [],
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Workflow;
}

const isDirty = (): boolean =>
  useTabStore.getState().tabs.find((t) => t.id === "wf1")?.isDirty ?? false;

describe("markTabCleanIfSaved", () => {
  beforeEach(() => {
    useTabStore.setState({
      tabs: [
        {
          id: "wf1",
          workflowId: "wf1",
          workspaceId: "ws1",
          name: "Orders",
          isDirty: true,
        },
      ],
      activeTabIdByWorkspace: { ws1: "wf1" },
    });
  });

  it("clears the tab when the canvas still holds what the save wrote", () => {
    const saved = makeWorkflow();
    const canvas = workflowToCanvas(saved);

    expect(markTabCleanIfSaved("wf1", saved, canvas)).toBe(true);
    expect(isDirty()).toBe(false);
  });

  it("keeps the tab dirty over an edit made while the save was in flight", () => {
    const saved = makeWorkflow();
    const canvas = workflowToCanvas(saved);
    const request = canvas.nodes[0];
    if (!request) throw new Error("representative graph is incomplete");
    // The user dragged the node after the save was sent.
    request.position = { x: 120, y: 40 };

    expect(markTabCleanIfSaved("wf1", saved, canvas)).toBe(false);
    expect(isDirty()).toBe(true);
  });

  it("keeps the tab dirty when the environment changed while saving", () => {
    const saved = makeWorkflow();
    const canvas = { ...workflowToCanvas(saved), selectedEnvironmentId: "env-2" };

    expect(markTabCleanIfSaved("wf1", saved, canvas)).toBe(false);
    expect(isDirty()).toBe(true);
  });

  it("keeps the tab dirty when the browser settings changed while saving", () => {
    const saved = makeWorkflow();
    const canvas = {
      ...workflowToCanvas(saved),
      browser: { locale: "fr-FR", timezoneId: "Europe/Paris" },
    };

    expect(markTabCleanIfSaved("wf1", saved, canvas)).toBe(false);
    expect(isDirty()).toBe(true);
  });

  it("clears the tab for a metadata-only difference, which the save did not send", () => {
    // A rename landing mid-save rewrites the row's name; the graph and the tab's
    // name come from the echo, so the canvas is still exactly what was written.
    const saved = makeWorkflow({ name: "Orders (renamed)", rev: 2 });

    expect(
      markTabCleanIfSaved("wf1", saved, workflowToCanvas(makeWorkflow())),
    ).toBe(true);
    expect(isDirty()).toBe(false);
  });

  it("keeps the tab dirty when the mid-gesture canvas cannot be serialised", () => {
    const saved = makeWorkflow();
    const canvas = workflowToCanvas(saved);
    const request = canvas.nodes[0];
    if (!request) throw new Error("representative graph is incomplete");
    request.type = "not-a-node-type";

    expect(markTabCleanIfSaved("wf1", saved, canvas)).toBe(false);
    expect(isDirty()).toBe(true);
  });
});

// A save's payload is built from the tab's workflow, which is how a rename keeps
// reaching the server even when the canvas never re-hydrated from its echo.
describe("the save payload after a rename", () => {
  it("carries the renamed workflow's name", () => {
    const opened = makeWorkflow();
    const canvas = workflowToCanvas(opened);
    const request = canvas.nodes[0];
    if (!request) throw new Error("representative graph is incomplete");
    request.position = { x: 80, y: 20 };

    const renamed = { ...opened, name: "Renamed", rev: 2 };

    expect(canvasToWorkflow(canvas, renamed).name).toBe("Renamed");
  });
});
