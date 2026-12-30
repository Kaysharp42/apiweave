import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ImportReference } from "@shared/types/ImportReference";

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-1",
    workspaceSlug: "ws-one",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));
const addImportedGroup = vi.hoisted(() => vi.fn());
vi.mock("../../contexts/PaletteContext", () => ({
  usePalette: () => ({ addImportedGroup }),
}));

const { ImportToNodesPanel } = await import("../ImportToNodesPanel");
const { HARImport } = await import("../HARImport");
const { OpenAPIImport } = await import("../OpenAPIImport");
const { ImportOwnValues } = await import("../molecules/ImportOwnValues");
const { CollectionExportImport } = await import("../CollectionExportImport");
const { default: useSidebarStore } = await import("../../stores/SidebarStore");

const references: ImportReference[] = [
  { reference: "secrets.API_TOKEN", places: ["headers"], requests: 3, hosts: ["api.example.com"], unknownServer: 0 },
  { reference: "env.BASE_URL", places: ["address"], requests: 12, hosts: [], unknownServer: 12 },
];
const SECRET = "Secret API_TOKEN: headers of 3 requests to api.example.com";
const VALUE = "Environment value BASE_URL: address of 12 requests; server unknown";

type Input = Record<string, unknown>;

/** The importers answer with an address that tells whether they were given something to keep. */
function installBridge(servers: (spec: string) => string[] = () => []) {
  const keeps = (input: Input) => Boolean((input["keep"] as string[] | undefined)?.length);
  const url = (input: Input) => (keeps(input) ? "kept" : "marked");
  const node = (input: Input) => ({ type: "http-request", label: "a", config: { method: "GET", url: url(input) } });
  const answers: Record<string, (input: Input) => unknown> = {
    "workflows.importOpenapi": (input) => ({
      nodes: [node(input)],
      stats: { apiTitle: "t", apiVersion: "1", totalEndpoints: 1 },
      workflow: { nodeCount: 3 },
      availableTags: [],
      availableServers: servers(String(input["spec"])).map((each) => ({ url: each, description: "" })),
      references,
    }),
    "workflows.importHar": (input) => ({
      nodes: [node(input)],
      stats: { totalEntries: 1, nodes: 3, edges: 2 },
      preview: [],
      items: [{ method: "GET", url: url(input), headers: "", body: "", time: 1 }],
      references,
    }),
    "projects.previewPostman": () => ({ projectName: "P", workflows: [], environment: null, requiredSecrets: [], warnings: [], references }),
    "projects.importPostman": () => ({ projectId: "p", workflowCount: 1, environmentCount: 0, requiredSecrets: [], missingSecrets: [], warnings: [] }),
    "projects.list": () => ({ items: [{ collectionId: "proj-1", name: "Shop", workflowCount: 0 }], total: 1 }),
  };
  const invoke = vi.fn(async (domain: string, action: string, input?: unknown) => {
    // A read with the ticks takes a moment, as a real one does: long enough for a second click.
    if (input && keeps(input as Input)) await new Promise((resolve) => setTimeout(resolve, 50));
    return { ok: true, data: answers[`${domain}.${action}`]?.(input as Input) ?? { items: [], total: 0 } };
  });
  vi.stubGlobal("__APIWEAVE_IPC__", { invoke, onRunProgress: () => () => undefined });
  const calls = (name: string): Input[] =>
    invoke.mock.calls.filter(([domain, action]) => `${domain}.${action}` === name).map(([, , input]) => input as Input);
  return { calls };
}

const file = (name: string, content: unknown) => new File([JSON.stringify(content)], name, { type: "application/json" });
const box = (name: string) => screen.findByRole("checkbox", { name });
const group = () => addImportedGroup.mock.lastCall![0] as { items: { url: string }[] };

afterEach(() => {
  vi.unstubAllGlobals();
  addImportedGroup.mockReset();
});

describe("an import that asks for the person's own values", () => {
  it("the panel asks with nothing ticked, then imports with what was ticked, and asks again for other settings", async () => {
    const { calls } = installBridge();
    const user = userEvent.setup();
    render(<ImportToNodesPanel isOpen onClose={() => {}} workflowId="wf-1" onTemplatesSaved={() => {}} />);
    await user.type(screen.getByRole("textbox", { name: "Or paste OpenAPI spec" }), "openapi: 3");
    const add = screen.getByRole("button", { name: "Add to nodes" });

    await user.click(add);

    expect(await box(SECRET)).not.toBeChecked();
    expect(await box(VALUE)).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("This file asks for 2 of your own values.");
    expect(calls("workflows.saveTemplates")).toHaveLength(0);

    await user.click(await box(VALUE));
    await user.click(screen.getByRole("checkbox", { name: /sanitize/i }));

    expect(screen.queryByRole("checkbox", { name: VALUE })).not.toBeInTheDocument();
    await user.click(add);
    expect(await box(VALUE)).not.toBeChecked();
    await user.click(await box(VALUE));
    await user.click(add);

    await waitFor(() => expect(calls("workflows.saveTemplates")).toHaveLength(1));
    expect(calls("workflows.importOpenapi").at(-1)).toMatchObject({ keep: ["env.BASE_URL"], sanitize: false });
  });

  it("the HAR dialog adds what a second read with the ticks answers, once, and starts over for another file", async () => {
    const { calls } = installBridge();
    const user = userEvent.setup();
    render(<HARImport onClose={() => {}} />);
    const upload = screen.getByLabelText("HAR file upload");
    await user.upload(upload, file("a.har", { log: 1 }));
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await user.click(await box(SECRET));

    await user.upload(upload, file("b.har", { log: 2 }));
    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(await box(SECRET)).not.toBeChecked();
    await user.click(await box(SECRET));
    await user.dblClick(screen.getByRole("button", { name: "Add to nodes" }));

    await waitFor(() => expect(addImportedGroup).toHaveBeenCalled());
    // Long enough for the read of a second click to have answered too.
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(addImportedGroup).toHaveBeenCalledTimes(1);
    expect(group().items.map((item) => item.url)).toEqual(["kept"]);
    expect(calls("workflows.importHar").at(-1)).toMatchObject({ dryRun: true, keep: ["secrets.API_TOKEN"] });
  });

  it("the OpenAPI dialog adds what a second read with the ticks answers", async () => {
    installBridge();
    const user = userEvent.setup();
    render(<OpenAPIImport onClose={() => {}} />);
    await user.upload(screen.getByLabelText("OpenAPI file upload"), file("a.json", { openapi: "3" }));
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await user.click(await box(SECRET));

    await user.click(screen.getByRole("button", { name: "Add to nodes" }));

    await waitFor(() => expect(addImportedGroup).toHaveBeenCalled());
    expect(group().items.map((item) => item.url)).toEqual(["kept"]);
  });

  it("the OpenAPI dialog takes a server picked from one file for that file only, and keeps a typed one", async () => {
    const offered = (spec: string) => (spec.includes("one") ? ["https://one.example", "https://two.example"] : ["https://b.example"]);
    const { calls } = installBridge(offered);
    const user = userEvent.setup();
    render(<OpenAPIImport onClose={() => {}} />);
    const upload = screen.getByLabelText("OpenAPI file upload");
    const preview = async () => {
      const before = calls("workflows.importOpenapi").length;
      await user.click(screen.getByRole("button", { name: "Preview" }));
      await waitFor(() => expect(calls("workflows.importOpenapi")).toHaveLength(before + 1));
      return calls("workflows.importOpenapi").at(-1)!["baseUrl"];
    };
    await user.upload(upload, file("a.json", { servers: [{ url: "https://one.example" }] }));
    expect(await preview()).toBe("https://one.example");
    await user.selectOptions(await screen.findByLabelText("Base URL (server)"), "https://two.example");

    await user.upload(upload, file("b.json", { servers: [{ url: "https://b.example" }] }));
    expect(await preview()).toBe("https://b.example");

    // A file that names no server is read with none, not with the last one.
    await user.upload(upload, file("n.json", { openapi: "3" }));
    expect(await preview()).toBeUndefined();

    const typed = screen.getByRole("textbox", { name: "Custom base URL (optional)" });
    await user.clear(typed);
    await user.type(typed, "https://mine.example");
    await user.upload(upload, file("c.json", { servers: [{ url: "https://c.example" }] }));
    expect(await preview()).toBe("https://mine.example");
  });

  it("draws the first 300 of a very long list and says how many it left out", async () => {
    const many = Array.from({ length: 305 }, (_, index) => ({ ...references[0]!, reference: `secrets.N${index}` }));
    render(<ImportOwnValues values={{ references: many, keep: [], found: () => {}, toggle: () => {}, reset: () => {}, chosen: async (preview) => preview }} />);

    expect(screen.getAllByRole("checkbox")).toHaveLength(300);
    expect(screen.getByText("Not listed here, and not taken over: 5 more.")).toBeInTheDocument();
  });

  it("the project tab asks before it creates the workflow", async () => {
    const { calls } = installBridge();
    useSidebarStore.setState({ activeWorkspaceId: "ws-1" });
    const user = userEvent.setup();
    render(<CollectionExportImport isOpen onClose={() => {}} mode="import-openapi" />);
    await user.selectOptions(await screen.findByLabelText("Select project"), "proj-1");
    await user.upload(screen.getByLabelText("Project OpenAPI file upload"), file("s.json", { openapi: "3" }));
    const go = screen.getByRole("button", { name: "Import to project" });

    await user.click(go);
    expect(await box(SECRET)).not.toBeChecked();
    expect(calls("workflows.create")).toHaveLength(0);
    await user.click(await box(SECRET));
    await user.click(go);

    await waitFor(() => expect(calls("workflows.create")).toHaveLength(1));
    expect(calls("workflows.importOpenapi").at(-1)).toMatchObject({ keep: ["secrets.API_TOKEN"] });
    expect(calls("workflows.create")[0]).toMatchObject({ nodeTemplates: [{ config: { url: "kept" } }] });
  });

  it("the Postman tab imports with what was ticked", async () => {
    const { calls } = installBridge();
    const user = userEvent.setup();
    render(<CollectionExportImport isOpen onClose={() => {}} mode="import-postman" />);
    await user.upload(screen.getByLabelText(/postman collection \(v2\.1\)/i), file("c.postman_collection.json", { info: {} }));
    await user.click(screen.getByRole("button", { name: /preview/i }));
    await user.click(await box(SECRET));

    await user.click(screen.getByRole("button", { name: /import as new project/i }));

    await waitFor(() => expect(calls("projects.importPostman")).toHaveLength(1));
    expect(calls("projects.importPostman")[0]).toMatchObject({ keep: ["secrets.API_TOKEN"] });
  });
});
