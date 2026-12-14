import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Dispatch, SetStateAction } from "react";
import type { Node } from "@xyflow/react";
import {
  __clearSwaggerCacheForTests,
  MAX_SWAGGER_CACHE_ENTRIES,
  SWAGGER_CACHE_TTL_MS,
  fetchSwaggerNodes,
  useSwaggerRefresh,
} from "./useSwaggerRefresh";
import { apiweave } from "../utils/apiweaveClient";
import type { ScopedEnvironment } from "../types/ScopedEnvironment";
import type { WorkflowCanvasNodeData } from "../types/WorkflowCanvasNodeData";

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

describe("fetchSwaggerNodes caching", () => {
  afterEach(() => {
    __clearSwaggerCacheForTests();
    vi.restoreAllMocks();
  });

  it("reuses the cached result across calls for the same key instead of refetching", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: {} });

    const doc = "https://api.example.com/swagger.json";
    await fetchSwaggerNodes("ws1", doc, false);
    await fetchSwaggerNodes("ws1", doc, false);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent in-flight requests for the same key into one fetch", async () => {
    let resolveResponse: (v: unknown) => void;
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockReturnValue(
        new Promise((resolve) => {
          resolveResponse = resolve;
        }),
      );

    const doc = "https://api.example.com/swagger.json";
    const first = fetchSwaggerNodes("ws1", doc, false);
    const second = fetchSwaggerNodes("ws1", doc, false);

    resolveResponse!({ nodes: [], stats: {} });

    await Promise.all([first, second]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("bypasses the cache when force=true", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: {} });

    const doc = "https://api.example.com/swagger.json";
    await fetchSwaggerNodes("ws1", doc, false);
    await fetchSwaggerNodes("ws1", doc, true);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("drops expired entries instead of returning stale results", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: {} });

    const doc = "https://api.example.com/swagger.json";
    await fetchSwaggerNodes("ws1", doc, false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const now = Date.now();
    const dateSpy = vi.spyOn(Date, "now").mockReturnValue(now + SWAGGER_CACHE_TTL_MS + 1);
    try {
      await fetchSwaggerNodes("ws1", doc, false);
    } finally {
      dateSpy.mockRestore();
    }

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("evicts the oldest entry once the cache exceeds its max size", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: {} });

    for (let i = 0; i < MAX_SWAGGER_CACHE_ENTRIES + 1; i++) {
      await fetchSwaggerNodes("ws1", `https://api.example.com/${i}.json`, false);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SWAGGER_CACHE_ENTRIES + 1);

    // The first key was the oldest and should have been evicted.
    await fetchSwaggerNodes("ws1", "https://api.example.com/0.json", false);
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SWAGGER_CACHE_ENTRIES + 2);
  });
});

function swaggerEnvironment(): ScopedEnvironment {
  return {
    environmentId: "env-1",
    name: "Production",
    swaggerDocUrl: "https://api.example.com/swagger.json",
    variables: {},
    scopeType: "workspace",
    scopeId: "ws1",
    isDefault: true,
    allowedWorkspaceIds: ["ws1"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("useSwaggerRefresh palette items", () => {
  const environments = [swaggerEnvironment()];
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
          config: {
            method: "GET",
            url: "https://api.example.com/users",
          },
        },
        {
          type: "http-request",
          label: "Create user",
          config: {
            method: "POST",
            url: "https://api.example.com/users",
          },
        },
        { type: "end", label: "End", config: {} },
      ],
      stats: { totalEndpoints: 2 },
    });

    const { result } = renderHook(() =>
      useSwaggerRefresh({
        workflowId: "wf-palette",
        selectedEnvironment: "env-1",
        environments,
        setNodes,
      }),
    );

    await waitFor(() => expect(palette.addImportedGroup).toHaveBeenCalled());

    const group = palette.addImportedGroup.mock.calls.at(-1)![0] as {
      items: Array<{ label: string; method: string }>;
    };
    expect(group.items.map((item) => item.label)).toEqual([
      "List users",
      "Create user",
    ]);
    expect(group.items.map((item) => item.method)).toEqual(["GET", "POST"]);

    await act(async () => {
      const refreshed = await result.current.refreshSwaggerTemplates({
        force: true,
      });
      expect(refreshed.endpointCount).toBe(2);
    });
  });
});
