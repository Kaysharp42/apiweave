import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { Workspace } from "../Workspace";
import useTabStore from "../../../stores/TabStore";
import useWorkspaceDialogsStore from "../../../stores/WorkspaceDialogsStore";
import type { WorkspaceTab } from "../../../types";

const scope = vi.hoisted(() => ({
  workspaceId: "ws-1" as string | null,
  workspaceSlug: "shop" as string | null,
  orgId: null as null,
  orgSlug: null as null,
  isReady: true,
}));

vi.mock("../../WorkflowCanvas", () => ({ default: () => null }));
vi.mock("../../VariablesPanel", () => ({ default: () => null }));
vi.mock("../../DynamicFunctionsHelper", () => ({ default: () => null }));
vi.mock("../../organisms/TabBar", () => ({
  TabBar: () => null,
  WORKSPACE_TABPANEL_ID: "workspace-tabpanel",
  workspaceTabId: (id: string) => `workspace-tab-${id}`,
}));
vi.mock("../WorkspaceCanvasPane", () => ({
  WorkspaceCanvasPane: ({ tab }: { readonly tab: { readonly id: string } }) => (
    <div data-testid="canvas-pane">{tab.id}</div>
  ),
}));
vi.mock("../../../hooks/useScopeContext", () => ({
  useScopeContext: () => scope,
}));
vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ currentOrg: { slug: "personal" } }),
}));
vi.mock("../../../stores/PendingEditsStore", () => ({
  confirmCloseTabs: vi.fn(async () => true),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function tab(id: string, workspaceId = "ws-1"): WorkspaceTab {
  return {
    id,
    workflowId: id,
    workspaceId,
    name: id,
    isDirty: false,
  };
}

function renderWorkspaceAt(path: string, active = true) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Workspace active={active} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function pressKey(key: string, ctrlKey = true): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    ctrlKey,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  scope.workspaceId = "ws-1";
  scope.workspaceSlug = "shop";
  scope.isReady = true;
  useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  useWorkspaceDialogsStore.setState({
    isNewWorkflowPromptOpen: false,
    isOpenFromGitOpen: false,
  });
});

afterEach(() => {
  cleanup();
});

describe("Workspace redirect to Home", () => {
  it("sends the workflows route to Home when no tab is open", async () => {
    renderWorkspaceAt("/personal/shop/workflows");

    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe(
        "/personal/shop/home",
      ),
    );
  });

  it("sends the single-slug workflows route to the workspace's Home", async () => {
    renderWorkspaceAt("/shop/workflows");

    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe(
        "/personal/shop/home",
      ),
    );
  });

  it("never redirects while another page covers the canvas", async () => {
    renderWorkspaceAt("/personal/shop/home", false);
    await act(async () => undefined);

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/shop/home",
    );
  });

  it("keeps the workflows route when the workspace has an active tab", async () => {
    useTabStore.setState({
      tabs: [tab("wf-1")],
      activeTabIdByWorkspace: { "ws-1": "wf-1" },
    });
    renderWorkspaceAt("/personal/shop/workflows");
    await act(async () => undefined);

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/shop/workflows",
    );
    expect(screen.getByTestId("canvas-pane")).toHaveTextContent("wf-1");
  });

  it("navigates to Home when the last tab closes", async () => {
    useTabStore.setState({
      tabs: [tab("wf-1")],
      activeTabIdByWorkspace: { "ws-1": "wf-1" },
    });
    renderWorkspaceAt("/personal/shop/workflows");
    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/shop/workflows",
    );

    act(() => useTabStore.getState().closeTab("wf-1"));

    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe(
        "/personal/shop/home",
      ),
    );
  });

  it("closes the last tab with Ctrl+W and lands on Home", async () => {
    useTabStore.setState({
      tabs: [tab("wf-1")],
      activeTabIdByWorkspace: { "ws-1": "wf-1" },
    });
    renderWorkspaceAt("/personal/shop/workflows");

    pressKey("w");

    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe(
        "/personal/shop/home",
      ),
    );
    expect(useTabStore.getState().tabs).toEqual([]);
  });
});

describe("Workspace shortcuts on Home", () => {
  it("opens the new-workflow prompt with Ctrl+N while Home is shown", () => {
    renderWorkspaceAt("/personal/shop/home", false);

    pressKey("n");

    expect(useWorkspaceDialogsStore.getState().isNewWorkflowPromptOpen).toBe(true);
  });

  it("keeps Ctrl+W off Home", () => {
    useTabStore.setState({
      tabs: [tab("wf-1")],
      activeTabIdByWorkspace: { "ws-1": "wf-1" },
    });
    renderWorkspaceAt("/personal/shop/home", false);

    const event = pressKey("w");

    expect(event.defaultPrevented).toBe(false);
    expect(useTabStore.getState().tabs).toHaveLength(1);
  });
});
