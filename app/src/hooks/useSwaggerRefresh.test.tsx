import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __clearSwaggerCacheForTests,
  MAX_SWAGGER_CACHE_ENTRIES,
  SWAGGER_CACHE_TTL_MS,
  fetchSwaggerNodes,
  useSwaggerRefresh,
} from "./useSwaggerRefresh";
import { apiweave } from "../utils/apiweaveClient";
import { PaletteProvider } from "../contexts/PaletteContext";
import type { ScopedEnvironment } from "../types/ScopedEnvironment";

/** A refresh with nothing in it; the caching tests never read the stats. */
const EMPTY_STATS = {
  totalEndpoints: 0,
  definitionCount: 0,
  failedDefinitionCount: 0,
};

const toastSuccess = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, warning: toastWarning, error: toastError },
}));

// The refresh hook reads the workspace off WorkspaceContext; the summary tests
// only need it ready.
vi.mock("./useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws1",
    workspaceSlug: "ws",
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
      .mockResolvedValue({ nodes: [], stats: EMPTY_STATS });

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

    resolveResponse!({ nodes: [], stats: EMPTY_STATS });

    await Promise.all([first, second]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("bypasses the cache when force=true", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: EMPTY_STATS });

    const doc = "https://api.example.com/swagger.json";
    await fetchSwaggerNodes("ws1", doc, false);
    await fetchSwaggerNodes("ws1", doc, true);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("drops expired entries instead of returning stale results", async () => {
    const fetchSpy = vi
      .spyOn(apiweave.workflows, "importOpenapiUrl")
      .mockResolvedValue({ nodes: [], stats: EMPTY_STATS });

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
      .mockResolvedValue({ nodes: [], stats: EMPTY_STATS });

    for (let i = 0; i < MAX_SWAGGER_CACHE_ENTRIES + 1; i++) {
      await fetchSwaggerNodes("ws1", `https://api.example.com/${i}.json`, false);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SWAGGER_CACHE_ENTRIES + 1);

    // The first key was the oldest and should have been evicted.
    await fetchSwaggerNodes("ws1", "https://api.example.com/0.json", false);
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_SWAGGER_CACHE_ENTRIES + 2);
  });
});

const ENVIRONMENT: ScopedEnvironment = {
  environmentId: "env-1",
  name: "Staging",
  swaggerDocUrl: "https://api.example.com/swagger.json",
  variables: {},
  scopeType: "workspace",
  scopeId: "ws1",
  isDefault: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("useSwaggerRefresh — the manual refresh summary", () => {
  function renderRefresh() {
    return renderHook(
      () =>
        useSwaggerRefresh({
          workflowId: "wf1",
          selectedEnvironment: ENVIRONMENT.environmentId,
          environments: [ENVIRONMENT],
          setNodes: vi.fn(),
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <PaletteProvider>{children}</PaletteProvider>
        ),
      },
    );
  }

  afterEach(() => {
    __clearSwaggerCacheForTests();
    vi.restoreAllMocks();
    toastSuccess.mockReset();
    toastWarning.mockReset();
    toastError.mockReset();
  });

  it("reports a complete refresh with the endpoint count and no warning", async () => {
    vi.spyOn(apiweave.workflows, "importOpenapiUrl").mockResolvedValue({
      nodes: [],
      stats: { totalEndpoints: 1, definitionCount: 1, failedDefinitionCount: 0 },
    });
    const { result } = renderRefresh();

    await act(async () => {
      result.current.handleManualSwaggerRefresh();
    });

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Swagger refreshed: 1 endpoint."),
    );
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("reports a partial refresh when a definition failed to import", async () => {
    vi.spyOn(apiweave.workflows, "importOpenapiUrl").mockResolvedValue({
      nodes: [],
      stats: { totalEndpoints: 88, definitionCount: 4, failedDefinitionCount: 1 },
    });
    const { result } = renderRefresh();

    await act(async () => {
      result.current.handleManualSwaggerRefresh();
    });

    await waitFor(() =>
      expect(toastWarning).toHaveBeenCalledWith(
        "Swagger refresh partial: 1 definition failed to import.",
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Swagger refreshed: 88 endpoints from 4 definitions.",
    );
  });
});

describe("useSwaggerRefresh — a specification that asks for the person's values", () => {
  afterEach(() => {
    __clearSwaggerCacheForTests();
    vi.restoreAllMocks();
    toastWarning.mockReset();
  });

  it("names what was left out and changes nothing the person typed", async () => {
    const meta = { source: "openapi", method: "GET", path: "/a", fingerprint: "|GET|/a|" };
    vi.spyOn(apiweave.workflows, "importOpenapiUrl").mockResolvedValue({
      nodes: [{ type: "http-request", config: { url: "[not imported: env.BASE]/a", openapiMeta: meta } }],
      references: ["env.BASE", ...Array.from({ length: 24 }, (_, index) => `env.N${index}`)].map((reference) => ({
        reference, places: ["address"], requests: 1, hosts: [], unknownServer: 1,
      })),
      stats: EMPTY_STATS,
    });
    const step = {
      id: "s",
      type: "http-request",
      position: { x: 0, y: 0 },
      data: { config: { url: "{{env.BASE}}/a", openapiMeta: meta } },
    };
    let nodes = [step];
    const { result } = renderHook(
      () =>
        useSwaggerRefresh({
          workflowId: "wf2",
          selectedEnvironment: ENVIRONMENT.environmentId,
          environments: [ENVIRONMENT],
          setNodes: (update) => {
            nodes = (update as unknown as (current: typeof nodes) => typeof nodes)(nodes);
          },
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <PaletteProvider>{children}</PaletteProvider>
        ),
      },
    );

    await act(async () => {
      result.current.handleManualSwaggerRefresh();
    });

    await waitFor(() =>
      expect(toastWarning).toHaveBeenCalledWith(
        `This specification asks for your own values. They were not taken over: env.BASE, ${Array.from({ length: 19 }, (_, index) => `env.N${index}`).join(", ")} and 5 more.`,
      ),
    );
    expect(nodes).toEqual([step]);
  });
});
