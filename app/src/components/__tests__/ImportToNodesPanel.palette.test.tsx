import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const palette = vi.hoisted(() => ({ addImportedGroup: vi.fn() }));
const workflows = vi.hoisted(() => ({
  importOpenapi: vi.fn(),
  importHar: vi.fn(),
  importCurl: vi.fn(),
  importWsdl: vi.fn(),
  saveTemplates: vi.fn(),
}));

vi.mock("../../contexts/PaletteContext", () => ({
  usePalette: () => ({ addImportedGroup: palette.addImportedGroup }),
}));
vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-1",
    workspaceSlug: "ws-one",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));
vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: { workflows },
}));

const { ImportToNodesPanel } = await import("../ImportToNodesPanel");

/** Every importer answers a workflow-shaped graph: Start, requests, End. */
const parsedWorkflow = {
  name: "Imported",
  description: "",
  nodes: [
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
  ],
  edges: [],
  variables: {},
  tags: [],
};

const importCases = [
  {
    tab: "OpenAPI",
    textbox: "Or paste OpenAPI spec",
    call: "importOpenapi",
    input: "openapi: 3.0.0",
    noun: "request(s)",
  },
  {
    tab: "HAR",
    textbox: "Or paste HAR content",
    call: "importHar",
    input: '{"log":{"entries":[]}}',
    noun: "request(s)",
  },
  {
    tab: "cURL",
    textbox: "cURL commands",
    call: "importCurl",
    input: "curl https://api.example.com/users",
    noun: "request(s)",
  },
  {
    tab: "WSDL",
    textbox: "WSDL",
    call: "importWsdl",
    input: '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"/>',
    noun: "SOAP request(s)",
  },
] as const;

describe("ImportToNodesPanel palette items", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each(importCases)(
    "$tab: lists and saves only the imported requests, not Start and End",
    async ({ tab, textbox, call, input, noun }) => {
      workflows[call].mockResolvedValue(parsedWorkflow);
      workflows.saveTemplates.mockResolvedValue({ workflowId: "wf-1" });

      const user = userEvent.setup();
      render(
        <ImportToNodesPanel
          isOpen
          onClose={vi.fn()}
          workflowId="wf-1"
          onTemplatesSaved={vi.fn()}
        />,
      );

      await user.click(screen.getByRole("tab", { name: tab }));
      const box = screen.getByRole("textbox", { name: textbox });
      await user.click(box);
      await user.paste(input);
      await user.click(screen.getByRole("button", { name: "Add to nodes" }));

      await waitFor(() =>
        expect(palette.addImportedGroup).toHaveBeenCalledTimes(1),
      );

      const group = palette.addImportedGroup.mock.calls[0]![0] as {
        items: Array<{ label: string; method: string }>;
      };
      expect(group.items.map((item) => item.label)).toEqual([
        "List users",
        "Create user",
      ]);
      expect(group.items.map((item) => item.method)).toEqual(["GET", "POST"]);

      expect(workflows.saveTemplates).toHaveBeenCalledTimes(1);
      const saved = workflows.saveTemplates.mock.calls[0]![2] as Array<{
        type?: string;
      }>;
      expect(saved.map((node) => node.type)).toEqual([
        "http-request",
        "http-request",
      ]);

      expect(
        await screen.findByText(`2 ${noun} saved and added to Add nodes panel`),
      ).toBeTruthy();
    },
  );
});
