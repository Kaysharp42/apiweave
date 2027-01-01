import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostmanImportPreview } from "@shared/types/PostmanImportPreview";
import type { PostmanImportResult } from "@shared/types/PostmanImportResult";
import { Sidebar } from "../Sidebar";
import { CollectionExportImport } from "../../CollectionExportImport";
import WorkflowExportImport from "../../WorkflowExportImport";
import { CanvasToolbarEnvironmentPicker } from "../../organisms/CanvasToolbarEnvironmentPicker";
import useEnvironmentStore from "../../../stores/EnvironmentStore";
import useNavigationStore from "../../../stores/NavigationStore";
import useSidebarStore from "../../../stores/SidebarStore";
import type { ScopedEnvironment } from "../../../types";

vi.mock("../../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-1",
    workspaceSlug: "personal",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));

vi.mock("../SidebarHead", () => ({ SidebarHead: () => null }));
vi.mock("../SidebarHeader", () => ({ SidebarHeader: () => null }));
vi.mock("../SidebarNav", () => ({ SidebarNav: () => null }));
vi.mock("../SidebarFooter", () => ({ SidebarFooter: () => null }));
vi.mock("../../organisms/WorkspaceRailButton", () => ({
  WorkspaceRailButton: () => null,
}));
vi.mock("../sidebar/ProjectList", () => ({ ProjectList: () => null }));
vi.mock("../sidebar/SettingsContent", () => ({ SettingsContent: () => null }));
vi.mock("../sidebar/SidebarRowDialogs", () => ({
  SidebarRowDialogs: () => null,
}));
vi.mock("../../CollectionManager", () => ({ default: () => null }));
vi.mock("../../molecules/ConfirmDialog", () => ({ ConfirmDialog: () => null }));
vi.mock("../../molecules/ProjectDeleteDialog", () => ({
  ProjectDeleteDialog: () => null,
}));
vi.mock("../../molecules/PromptDialog", () => ({ PromptDialog: () => null }));

const noop = (): void => undefined;

function environment(environmentId: string, name: string): ScopedEnvironment {
  return {
    environmentId,
    name,
    variables: {},
    scopeType: "workspace",
    scopeId: "ws-1",
    isDefault: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const LOCAL = environment("env-local", "Local");

/** The option list of the same environment picker the app shows. */
function EnvironmentPicker() {
  const environments = useEnvironmentStore((state) => state.environments);
  return (
    <CanvasToolbarEnvironmentPicker
      environments={environments}
      selectedEnvironment=""
      onEnvironmentChange={noop}
      onEnvironmentSettings={noop}
      showLabel
      workflowId="wf-1"
    />
  );
}

let listed: ScopedEnvironment[];

function installBridge() {
  const preview: PostmanImportPreview = {
    projectName: "Nursery",
    workflows: [{ name: "Plants", requestCount: 1 }],
    environment: { name: "Postman: Nursery", variableCount: 1 },
    requiredSecrets: [],
    warnings: [],
  };
  const result: PostmanImportResult = {
    projectId: "proj-1",
    workflowCount: 1,
    environmentCount: 1,
    requiredSecrets: [],
    missingSecrets: [],
    warnings: [],
  };
  const invoke = vi.fn(async (domain: string, action: string) => {
    const key = `${domain}.${action}`;
    if (key === "environments.list") {
      return { ok: true, data: { items: listed } };
    }
    if (key === "projects.previewPostman") {
      return { ok: true, data: preview };
    }
    if (key === "projects.importPostman") {
      listed = [...listed, environment("env-postman", "Postman: Nursery")];
      return { ok: true, data: result };
    }
    if (key === "workflows.import") {
      listed = [...listed, environment("env-bundle", "Bundle: Plants")];
      return {
        ok: true,
        data: {
          workflowId: "wf-imported",
          name: "Plants",
          nodeCount: 1,
          edgeCount: 0,
          secretReferences: [],
          warnings: [],
        },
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

const collection = {
  info: {
    name: "Nursery",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  item: [{ name: "Plants", request: { method: "GET", url: "https://example.test/plants" } }],
};

beforeEach(() => {
  listed = [LOCAL];
  useSidebarStore.setState({
    workflows: [],
    allWorkflows: [],
    projects: [],
    isRefreshing: false,
    workflowsFailed: false,
    projectsFailed: false,
    searchQuery: "",
    workflowVersion: 0,
    projectVersion: 0,
    activeWorkspaceId: null,
  });
  useEnvironmentStore.setState({
    environments: [],
    loadedWorkspaceId: null,
    selectedEnvironmentByWorkflow: {},
    isLoading: false,
  });
  useNavigationStore.setState({ selectedNavVal: "workflows" });
  installBridge();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ClosablePostmanImport() {
  const [open, setOpen] = useState(true);
  return open ? (
    <CollectionExportImport
      isOpen
      onClose={() => setOpen(false)}
      mode="import-postman"
    />
  ) : null;
}

function ClosableWorkflowImport() {
  const [open, setOpen] = useState(true);
  return open ? (
    <WorkflowExportImport initialTab="import" onClose={() => setOpen(false)} />
  ) : null;
}

function renderWithSidebar(children: React.ReactNode) {
  return render(
    <MemoryRouter>
      <Sidebar
        collapsed={false}
        onToggleCollapsed={noop}
        onRevealSection={noop}
      />
      {children}
    </MemoryRouter>,
  );
}

describe("Sidebar environments after an import", () => {
  it("offers the environment a Postman import created without a restart", async () => {
    const user = userEvent.setup();
    renderWithSidebar(
      <>
        <EnvironmentPicker />
        <ClosablePostmanImport />
      </>,
    );

    await user.upload(
      screen.getByLabelText(/postman collection \(v2\.1\)/i),
      new File([JSON.stringify(collection)], "nursery.postman_collection.json", {
        type: "application/json",
      }),
    );
    await user.click(screen.getByRole("button", { name: /preview/i }));
    await screen.findByText("Plants");
    await user.click(screen.getByRole("button", { name: /import as new project/i }));
    await screen.findByText(/created a project with 1 workflow/i);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const picker = await screen.findByRole("button", {
      name: "Environment: No environment",
    });
    await user.click(picker);
    expect(
      await screen.findByRole("option", { name: "Postman: Nursery" }),
    ).toBeInTheDocument();
  });

  it("offers the environment a workflow bundle import created without a restart", async () => {
    const user = userEvent.setup();
    renderWithSidebar(
      <>
        <EnvironmentPicker />
        <ClosableWorkflowImport />
      </>,
    );

    fireEvent.change(screen.getByLabelText("Or paste JSON"), {
      target: {
        value: JSON.stringify({
          workflow: { name: "Plants", nodes: [], edges: [] },
          environments: [{ environmentId: "env-b", name: "Bundle: Plants" }],
        }),
      },
    });
    await user.click(screen.getByRole("button", { name: /import workflow/i }));
    await screen.findByText(/import successful/i);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const picker = await screen.findByRole("button", {
      name: "Environment: No environment",
    });
    await user.click(picker);
    expect(
      await screen.findByRole("option", { name: "Bundle: Plants" }),
    ).toBeInTheDocument();
  });
});
