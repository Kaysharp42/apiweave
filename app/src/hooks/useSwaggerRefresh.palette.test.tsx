import { act, renderHook, waitFor } from "@testing-library/react";
import type { Dispatch, SetStateAction } from "react";
import type { Node } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { __clearSwaggerCacheForTests, useSwaggerRefresh } from "./useSwaggerRefresh";
import { apiweave } from "../utils/apiweaveClient";
import type { ScopedEnvironment } from "../types/ScopedEnvironment";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";

// The palette is mocked so the test can read the group the hook hands it.
const palette = vi.hoisted(() => ({
  addImportedGroup: vi.fn(),
  removeImportedGroup: vi.fn(),
}));

vi.mock("../contexts/PaletteContext", () => ({
  usePalette: () => ({
    importedGroups: [],
    addImportedGroup: palette.addImportedGroup,
    removeImportedGroup: palette.removeImportedGroup,
    clearImportedGroups: vi.fn(),
  }),
}));

vi.mock("./useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws1",
    workspaceSlug: "ws-one",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));

const ENVIRONMENT: ScopedEnvironment = {
  environmentId: "env-1",
  name: "Production",
  swaggerDocUrl: "https://api.example.com/swagger.json",
  variables: {},
  scopeType: "workspace",
  scopeId: "ws1",
  isDefault: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("useSwaggerRefresh palette items", () => {
  const setNodes = (() => {}) as Dispatch<
    SetStateAction<Node<WorkflowCanvasNodeData>[]>
  >;

  afterEach(() => {
    __clearSwaggerCacheForTests();
    palette.addImportedGroup.mockClear();
    palette.removeImportedGroup.mockClear();
    vi.restoreAllMocks();
  });

  it("lists only the request nodes of the merged workflow, not its Start and End", async () => {
    vi.spyOn(apiweave.workflows, "importOpenapiUrl").mockResolvedValue({
      nodes: [
        { type: "start", label: "Start", config: {} },
        {
          type: "http-request",
          label: "List users",
          config: { method: "GET", url: "https://api.example.com/users" },
        },
        {
          type: "http-request",
          label: "Create user",
          config: { method: "POST", url: "https://api.example.com/users" },
        },
        { type: "end", label: "End", config: {} },
      ],
      stats: { totalEndpoints: 2, definitionCount: 1, failedDefinitionCount: 0 },
    });

    const { result } = renderHook(() =>
      useSwaggerRefresh({
        workflowId: "wf-palette",
        selectedEnvironment: ENVIRONMENT.environmentId,
        environments: [ENVIRONMENT],
        setNodes,
      }),
    );

    await waitFor(() => expect(palette.addImportedGroup).toHaveBeenCalled());

    const group = palette.addImportedGroup.mock.calls.at(-1)![0] as {
      items: Array<{ label: string; method: string }>;
    };
    expect(group.items.map((item) => item.label)).toEqual(["List users", "Create user"]);
    expect(group.items.map((item) => item.method)).toEqual(["GET", "POST"]);

    await act(async () => {
      const refreshed = await result.current.refreshSwaggerTemplates({ force: true });
      expect(refreshed.endpointCount).toBe(2);
    });
  });
});
