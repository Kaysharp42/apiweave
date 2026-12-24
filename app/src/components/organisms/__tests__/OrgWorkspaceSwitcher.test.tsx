import { act } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { OrgWorkspaceSwitcher } from "../OrgWorkspaceSwitcher";
import { WorkspaceSwitcherHost } from "../WorkspaceSwitcherHost";
import useTabStore from "../../../stores/TabStore";
import { registerPendingEdits } from "../../../stores/PendingEditsStore";
import { useWorkspaceSwitcherShortcut } from "../../../hooks/useWorkspaceSwitcherShortcut";
import { UnsavedChangesDialog } from "../UnsavedChangesDialog";
import { installGitBridge, trackedStatus } from "../../../__tests__/gitFixtures";
import type { WorkspaceContextValue } from "../../../types";
import type { Workspace } from "../../../types/Workspace";
import type { GitBridge } from "@shared/types/GitBridge";
import type { Workflow } from "@shared/types/Workflow";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockSwitchTo = vi.fn();
const mockRefresh = vi.fn<() => Promise<void>>();

const defaultContext: WorkspaceContextValue = {
  availableWorkspaces: [],
  currentWorkspace: null,
  currentOrg: null,
  orgs: [],
  switchTo: mockSwitchTo,
  refresh: mockRefresh,
  isLoading: false,
};

vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => defaultContext,
}));

function setContext(overrides: Partial<WorkspaceContextValue>): void {
  Object.assign(defaultContext, overrides);
}

function renderSwitcher() {
  return render(
    <MemoryRouter>
      <OrgWorkspaceSwitcher />
      <WorkspaceSwitcherHost />
    </MemoryRouter>,
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    workspaceId: "ws-1",
    slug: "default",
    name: "Default",
    description: null,
    isPersonal: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("OrgWorkspaceSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    mockRefresh.mockResolvedValue(undefined);
    setContext({
      availableWorkspaces: [],
      currentWorkspace: null,
          refresh: mockRefresh,
      isLoading: false,
    });
  });

  it("shows loading skeleton when isLoading is true", () => {
    setContext({ isLoading: true });
    const { container } = renderSwitcher();
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });

  it("renders trigger button with personal label when no workspace is selected", () => {
    const personalWs = makeWorkspace({ name: "Personal" });
    setContext({
      availableWorkspaces: [personalWs],
      currentWorkspace: personalWs,
    });
    renderSwitcher();
    expect(screen.getByLabelText(/Switch workspace/)).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
  });

  it("opens dropdown on trigger click and shows workspaces", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ name: "Personal", isPersonal: true });
    const otherWs = makeWorkspace({
      workspaceId: "ws-2",
      slug: "main",
      name: "Main",
      isPersonal: false,
    });
    setContext({
      availableWorkspaces: [personalWs, otherWs],
      currentWorkspace: personalWs,
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Workspaces" })).toBeInTheDocument();
    });

    expect(screen.getAllByText("Personal").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Main")).toBeInTheDocument();
  });

  it("calls switchTo when a workspace option is clicked", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ isPersonal: true });
    const otherWs = makeWorkspace({
      workspaceId: "ws-2",
      slug: "main",
      name: "Main",
      isPersonal: false,
    });
    setContext({
      availableWorkspaces: [personalWs, otherWs],
      currentWorkspace: personalWs,
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Workspaces" })).toBeInTheDocument();
    });

    const mainOption = screen.getByText("Main");
    await user.click(mainOption);

    expect(mockSwitchTo).toHaveBeenCalledWith("main");
  });

  it("describes a non-personal workspace as local to this device", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ name: "Kyra", isPersonal: true });
    const localWs = makeWorkspace({
      workspaceId: "ws-local",
      slug: "kyra-local",
      name: "Kyra local",
      isPersonal: false,
    });
    setContext({
      availableWorkspaces: [personalWs, localWs],
      currentWorkspace: localWs,
    });

    renderSwitcher();
    expect(screen.getByText("On this device")).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Switch workspace/));
    expect(screen.getAllByText("On this device").length).toBeGreaterThanOrEqual(1);
  });

  it("closes dropdown on Escape key", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ isPersonal: true });
    setContext({
      availableWorkspaces: [personalWs],
      currentWorkspace: personalWs,
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Workspaces" })).toBeInTheDocument();
    });

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("listbox", { name: "Workspaces" })).not.toBeInTheDocument();
    });
  });

  it('shows "No workspaces available" when list is empty', async () => {
    const user = userEvent.setup();
    setContext({ availableWorkspaces: [] });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    await waitFor(() => {
      expect(screen.getByText("No workspaces available")).toBeInTheDocument();
    });
  });

  it("marks the active workspace with aria-selected", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ isPersonal: true });
    setContext({
      availableWorkspaces: [personalWs],
      currentWorkspace: personalWs,
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    await waitFor(() => {
      const options = screen.getAllByRole("option");
      expect(options).toHaveLength(1);
      expect(options[0]).toHaveAttribute("aria-selected", "true");
    });
  });

  it("offers only workspace creation without git, as in the web interface", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ isPersonal: true });
    setContext({
      availableWorkspaces: [personalWs],
      currentWorkspace: personalWs,
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    expect(
      screen.getByRole("button", { name: "New workspace" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open from git…" }),
    ).not.toBeInTheDocument();
  });

  it("shows each tracked row's sync state as an icon named by its tooltip, and leaves the rest alone", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ name: "Personal", isPersonal: true });
    const otherWs = makeWorkspace({
      workspaceId: "ws-2",
      slug: "main",
      name: "Main",
      isPersonal: false,
    });
    setContext({
      availableWorkspaces: [personalWs, otherWs],
      currentWorkspace: personalWs,
    });
    installGitBridge(trackedStatus(), {
      statusAll: vi.fn(async () => [
        trackedStatus(),
        trackedStatus({ workspaceId: "ws-2", remoteUrl: null, lastSyncedAt: null, uncommitted: true }),
      ]),
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    const personal = await screen.findByRole("option", { name: /Personal/ });
    const synced = within(personal).getByRole("img", { name: "Synced" });
    await user.hover(synced);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Synced");
    const main = screen.getByRole("option", { name: /Main/ });
    expect(
      within(main).getByRole("img", { name: "Local history · uncommitted" }),
    ).toBeInTheDocument();
  });

  it("gives an untracked row no icon, and follows a status change for a row it did have", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ name: "Personal", isPersonal: true });
    const otherWs = makeWorkspace({
      workspaceId: "ws-2",
      slug: "main",
      name: "Main",
      isPersonal: false,
    });
    setContext({
      availableWorkspaces: [personalWs, otherWs],
      currentWorkspace: personalWs,
    });
    const { push } = installGitBridge(trackedStatus(), {
      statusAll: vi.fn(async () => [trackedStatus()]),
    });

    renderSwitcher();
    await user.click(screen.getByLabelText(/Switch workspace/));

    const personal = await screen.findByRole("option", { name: /Personal/ });
    await waitFor(() => expect(within(personal).getByRole("img", { name: "Synced" })).toBeInTheDocument());
    expect(within(screen.getByRole("option", { name: /Main/ })).queryByRole("img")).toBeNull();

    act(() => push(trackedStatus({ state: "syncing" })));

    await waitFor(() =>
      expect(
        within(screen.getByRole("option", { name: /Personal/ })).getByRole("img", { name: "Syncing" }),
      ).toBeInTheDocument(),
    );
  });

  it("opens the open-from-git dialog from its menu entry", async () => {
    const user = userEvent.setup();
    const personalWs = makeWorkspace({ isPersonal: true });
    setContext({
      availableWorkspaces: [personalWs],
      currentWorkspace: personalWs,
    });
    installGitBridge(trackedStatus());

    renderSwitcher();
    expect(
      screen.queryByRole("dialog", { name: "Open workspace from git" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Switch workspace/));
    await user.click(screen.getByRole("button", { name: "Open from git…" }));

    expect(
      await screen.findByRole("dialog", { name: "Open workspace from git" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Repository URL")).toBeInTheDocument();
  });
});

describe("OrgWorkspaceSwitcher's branches", () => {
  const shop = makeWorkspace({ workspaceId: "ws-1", slug: "shop", name: "Shop" });
  const billing = makeWorkspace({
    workspaceId: "ws-2",
    slug: "billing",
    name: "Billing",
    isPersonal: false,
  });
  const branch = (name: string) => ({
    name,
    local: true,
    lastAuthor: "Ada",
    lastCommitAt: "2026-10-19T09:00:00.000Z",
  });

  function install(
    shopStatus = trackedStatus(),
    overrides: Partial<GitBridge> = {},
  ) {
    return installGitBridge(shopStatus, {
      statusAll: vi.fn(async () => [
        shopStatus,
        trackedStatus({ workspaceId: "ws-2" }),
      ]),
      listBranches: vi.fn(async () => [branch("main"), branch("fix/vat")]),
      ...overrides,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    useTabStore.setState({ tabs: [] });
    setContext({
      availableWorkspaces: [shop, billing],
      currentWorkspace: shop,
      isLoading: false,
    });
  });

  const button = () => screen.getByRole("button", { name: /^Switch workspace/ });

  async function openMenu() {
    const user = userEvent.setup();
    renderSwitcher();
    await waitFor(() => expect(button()).toHaveAccessibleName(/branch/));
    await user.click(button());
    return user;
  }

  it("is plain on the main branch and violet, naming the branch, off it", async () => {
    const { push } = install();
    renderSwitcher();

    await waitFor(() =>
      expect(button()).toHaveAccessibleName("Switch workspace: Shop, main branch"),
    );
    expect(button().outerHTML).not.toContain("--aw-branch-edge");

    act(() => push(trackedStatus({ branch: "fix/vat" })));

    expect(button()).toHaveAccessibleName("Switch workspace: Shop, fix/vat branch");
    expect(button().className).toContain("--aw-branch-edge");
    expect(button()).toHaveTextContent("fix/vat");
  });

  it("switches another workspace's branch and moves to it with one click", async () => {
    const { bridge } = install();
    const user = await openMenu();

    await user.hover(screen.getByRole("option", { name: /Billing/ }));
    const list = await screen.findByRole("listbox", { name: "Branches of Billing" });
    await user.click(await within(list).findByRole("option", { name: /fix\/vat/ }));

    await waitFor(() => expect(mockSwitchTo).toHaveBeenCalledWith("billing"));
    expect(bridge.switchBranch).toHaveBeenCalledWith("ws-2", "fix/vat");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("keeps a refusal in the menu and stays where it was", async () => {
    install(trackedStatus(), {
      switchBranch: vi.fn(async () => {
        throw new Error("A run is in progress in this workspace.");
      }),
    });
    const user = await openMenu();

    await user.hover(screen.getByRole("option", { name: /Billing/ }));
    const list = await screen.findByRole("listbox", { name: "Branches of Billing" });
    await user.click(await within(list).findByRole("option", { name: /fix\/vat/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A run is in progress in this workspace.",
    );
    expect(mockSwitchTo).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox", { name: "Workspaces" })).toBeInTheDocument();
  });

  it("creates a branch from the name typed, starting at the open branch", async () => {
    const { bridge } = install();
    const user = await openMenu();

    await screen.findByRole("option", { name: /fix\/vat/ });
    await user.keyboard("feat/new{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "New branch in Shop" });
    expect(within(dialog).getByRole("textbox", { name: "Branch name" })).toHaveValue("feat/new");
    await user.click(within(dialog).getByRole("button", { name: "Create branch" }));

    await waitFor(() =>
      expect(bridge.createBranch).toHaveBeenCalledWith("ws-1", "feat/new", "main"),
    );
  });

  it("answers an Enter pressed before the branches were read", async () => {
    let read: (branches: ReturnType<typeof branch>[]) => void = () => undefined;
    install(trackedStatus(), {
      listBranches: vi.fn(
        () => new Promise<ReturnType<typeof branch>[]>((resolve) => (read = resolve)),
      ),
    });
    const user = await openMenu();

    await screen.findByRole("combobox", { name: "Find or create a branch" });
    await user.keyboard("feat/new{Enter}");
    await act(async () => read([branch("main")]));

    const dialog = await screen.findByRole("dialog", { name: "New branch in Shop" });
    expect(within(dialog).getByRole("textbox", { name: "Branch name" })).toHaveValue("feat/new");
  });

  it("opens the highlighted branch after a refresh adds rows above it", async () => {
    let refreshed: (list: ReturnType<typeof branch>[]) => void = () => {};
    const { bridge } = install(trackedStatus(), {
      listBranches: vi.fn((_id: string, refresh?: boolean) =>
        refresh
          ? new Promise<ReturnType<typeof branch>[]>((resolve) => {
              refreshed = resolve;
            })
          : Promise.resolve([branch("main"), branch("fix/vat")]),
      ),
    });
    const user = await openMenu();
    await screen.findByRole("option", { name: /fix\/vat/ });
    await user.keyboard("{ArrowDown}");

    await act(async () =>
      refreshed([branch("main"), branch("docs"), branch("fix/vat")]),
    );
    await screen.findByRole("option", { name: /docs/ });
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(bridge.switchBranch).toHaveBeenCalledWith("ws-1", "fix/vat"),
    );
  });

  it("puts the branch named exactly what was typed under Enter", async () => {
    const { bridge } = install(trackedStatus({ branch: "fix/vat-2" }), {
      listBranches: vi.fn(async () => [branch("main"), branch("fix/vat-2"), branch("fix/vat")]),
    });
    const user = await openMenu();
    await screen.findByRole("option", { name: /^main/ });
    await user.keyboard("fix/vat{Enter}");

    await waitFor(() =>
      expect(bridge.switchBranch).toHaveBeenCalledWith("ws-1", "fix/vat"),
    );
  });

  it("answers the shortcut only with no other dialog open and no switch running", async () => {
    install(trackedStatus(), { switchBranch: vi.fn(() => new Promise<never>(() => {})) });
    function Shortcut() {
      useWorkspaceSwitcherShortcut();
      return null;
    }
    render(<Shortcut />);
    const user = userEvent.setup();
    renderSwitcher();
    await waitFor(() => expect(button()).toHaveAccessibleName(/branch/));
    const press = () => user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    const menu = () => screen.queryByRole("listbox", { name: "Workspaces" });

    const other = document.body.appendChild(document.createElement("div"));
    other.setAttribute("role", "dialog");
    await press();
    expect(menu()).not.toBeInTheDocument();
    other.remove();

    await press();
    expect(menu()).toBeInTheDocument();
    // From the search field too.
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
    await press();
    await waitFor(() => expect(menu()).not.toBeInTheDocument());

    await press();
    await user.click(await screen.findByRole("option", { name: /fix\/vat/ }));
    await press();
    expect(menu()).toBeInTheDocument();
    // The footer's ways out wait for the switch too.
    expect(screen.getByRole("button", { name: "New workspace" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open from git…" })).toBeDisabled();
  });

  it("names each workspace's repository from its remote", async () => {
    install(trackedStatus(), {
      statusAll: vi.fn(async () => [
        trackedStatus({ remoteUrl: "git@github.com:acme/shop-api-tests.git" }),
        trackedStatus({ workspaceId: "ws-2", remoteUrl: "ssh://git@gitlab.com/acme/partner.git" }),
      ]),
    });
    await openMenu();

    expect(screen.getByRole("option", { name: /Shop/ })).toHaveTextContent("acme/shop-api-tests");
    expect(screen.getByRole("option", { name: /Billing/ })).toHaveTextContent("gitlab.com/acme/partner");
  });

  it("does not switch when the unsaved edits prompt is cancelled", async () => {
    const { bridge } = install();
    useTabStore.getState().openTab({
      workflowId: "wf-1",
      workspaceId: "ws-1",
      name: "Checkout",
      nodes: [],
      edges: [],
      variables: {},
    } as unknown as Workflow);
    const unregister = registerPendingEdits("wf-1", {
      flush: async () => undefined,
      save: async () => undefined,
      isUnsaved: () => true,
    });
    render(<UnsavedChangesDialog />);
    const user = await openMenu();

    await user.click(await screen.findByRole("option", { name: /fix\/vat/ }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /fix\/vat/ })).toBeEnabled(),
    );
    expect(bridge.switchBranch).not.toHaveBeenCalled();
    unregister();
  });
});
