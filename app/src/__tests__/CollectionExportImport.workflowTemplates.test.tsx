import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CollectionExportImport } from "../components/CollectionExportImport";
import useSidebarStore from "../stores/SidebarStore";
import type { Project } from "../types/Project";
import type { ScopeContext } from "../types";

type TestIpcBridge = NonNullable<Window["__APIWEAVE_IPC__"]>;

const mockScope = vi.hoisted(
  (): ScopeContext => ({
    workspaceId: "ws-1",
    workspaceSlug: "personal",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
);

vi.mock("../hooks/useScopeContext", () => ({
  useScopeContext: () => mockScope,
}));

const project: Project = {
  id: "proj-1",
  collectionId: "proj-1",
  name: "Shop API",
  workflowCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** Every importer answers a workflow-shaped graph: Start, requests, End. */
const parsedNodes = [
  {
    nodeId: "n-start",
    type: "start",
    label: "Start",
    position: { x: 0, y: 0 },
    config: {},
  },
  {
    nodeId: "n-1",
    type: "http-request",
    label: "List users",
    position: { x: 0, y: 0 },
    config: { method: "GET", url: "https://api.example.com/users" },
  },
  {
    nodeId: "n-2",
    type: "http-request",
    label: "Create user",
    position: { x: 0, y: 0 },
    config: { method: "POST", url: "https://api.example.com/users" },
  },
  {
    nodeId: "n-end",
    type: "end",
    label: "End",
    position: { x: 0, y: 0 },
    config: {},
  },
];

function installBridge(): ReturnType<typeof vi.fn<TestIpcBridge["invoke"]>> {
  const invoke = vi.fn<TestIpcBridge["invoke"]>(async (domain, action) => {
    const call = `${domain}.${action}`;
    if (call === "projects.list") {
      return { ok: true, data: { items: [project], total: 1 } };
    }
    if (call === "workflows.importOpenapi") {
      return { ok: true, data: { nodes: parsedNodes } };
    }
    if (call === "workflows.create") {
      return {
        ok: true,
        data: { workflowId: "wf-new", workspaceId: "ws-1", name: "Imported" },
      };
    }
    return { ok: true, data: { items: [], total: 0 } };
  });
  vi.stubGlobal("__APIWEAVE_IPC__", {
    invoke,
    onRunProgress: () => () => undefined,
  });
  return invoke;
}

describe("CollectionExportImport workflow templates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates the workflow with only the imported requests as templates", async () => {
    useSidebarStore.setState({ activeWorkspaceId: "ws-1", projects: [project] });
    const user = userEvent.setup();
    const invoke = installBridge();

    render(
      <CollectionExportImport
        isOpen
        onClose={vi.fn()}
        mode="import-openapi"
      />,
    );

    await user.selectOptions(
      await screen.findByLabelText("Select project"),
      "proj-1",
    );
    await user.upload(
      screen.getByLabelText("Project OpenAPI file upload"),
      new File([JSON.stringify({ openapi: "3.0.0" })], "shop.json", {
        type: "application/json",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Import to project" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "workflows",
        "create",
        expect.objectContaining({ nodeTemplates: expect.any(Array) }),
      ),
    );

    const createCall = invoke.mock.calls.find(
      ([domain, action]) => `${domain}.${action}` === "workflows.create",
    );
    const input = createCall![2] as {
      nodeTemplates: Array<{ type?: string; label?: string }>;
    };
    expect(input.nodeTemplates.map((node) => node.label)).toEqual([
      "List users",
      "Create user",
    ]);
    expect(input.nodeTemplates.map((node) => node.type)).toEqual([
      "http-request",
      "http-request",
    ]);

    expect(
      await screen.findByText(
        "Workflow created in project with 2 imported templates.",
      ),
    ).toBeInTheDocument();
  });
});
