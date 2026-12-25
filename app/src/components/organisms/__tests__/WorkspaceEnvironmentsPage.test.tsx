import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import WorkspaceEnvironmentsPage from "../../../pages/WorkspaceEnvironmentsPage";
import useEnvironmentStore from "../../../stores/EnvironmentStore";
import { apiweave } from "../../../utils/apiweaveClient";
import type { ScopedEnvironment } from "../../../types";

let reloadRecords: () => void | Promise<void> = () => undefined;

const source = readFileSync(
  join(process.cwd(), "src/pages/WorkspaceEnvironmentsPage.tsx"),
  "utf8",
);

describe("WorkspaceEnvironmentsPage", () => {
  it("shows loading spinner initially", () => {
    expect(source).toContain(
      '<WorkspacePageFallback head={head} header={header} state="loading" />',
    );
  });

  it("renders page header with title", () => {
    expect(source).toContain("Environments");
  });

  it('renders "New environment" button', () => {
    expect(source).toContain("New environment");
  });

  it("groups the environments by the workspace that owns them", () => {
    expect(source).toContain("<WorkspaceEnvironmentGroups");
    expect(source).toContain("activeWorkspaceId={workspaceId}");
  });

  it("offers duplicate and move-to-workspace for an environment", () => {
    expect(source).toContain("<ItemTransferDialogs");
    expect(source).toContain('kind="environment"');
    expect(source).toContain(".list(workspace.workspaceId)");
    expect(source).toContain("apiweave.environments.moveToWorkspace(");
  });

  it("acts on each environment through the workspace that owns it, not the active one", () => {
    // A move/duplicate driven from another workspace's group must pass THAT
    // workspace as the source, or the server rejects it as not_found.
    expect(source).toContain("duplicating.workspaceId");
    expect(source).toContain("moving.workspaceId");
  });

  it('shows "Select an environment" empty state when no env is selected', () => {
    expect(source).toContain('title="Select an environment"');
  });

  it("loads workspace-scoped environment data via API", () => {
    expect(source).toContain("fetchEnvironments(workspaceId)");
    // Each group is read through the workspace-scoped, per-workspace authorized
    // list — never a list-every-environment endpoint that steps around it.
    expect(source).toContain("apiweave.workspaces.list()");
    expect(source).toContain(".list(workspace.workspaceId)");
  });

  it("saves edited environment variables", () => {
    // Create and update both build their payload through the shared
    // environmentWritePayload(), which is where `variables: data.variables`
    // now lives — no more duplicated inline object per handler.
    expect(source).toContain("variables: data.variables");
    expect(source.match(/environmentWritePayload\(data\)/g)).toHaveLength(2);
  });
});

// ---- The delete confirmation -------------------------------------------------

vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { workspaceId: "ws-1", name: "Personal" },
    isLoading: false,
  }),
}));

vi.mock("../../../hooks/useAgentWriteRefresh", () => ({
  default: (_domains: unknown, refresh: typeof reloadRecords) => {
    reloadRecords = refresh;
  },
}));

vi.mock("../../../utils/apiweaveClient", () => ({
  apiweave: {
    workspaces: { list: vi.fn() },
    environments: {
      list: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      setDefault: vi.fn(),
    },
    workflows: { list: vi.fn() },
  },
}));

const staging: ScopedEnvironment = {
  environmentId: "env-staging",
  name: "Staging",
  variables: {},
  scopeType: "workspace",
  scopeId: "ws-1",
  isDefault: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/personal/personal/settings/environments"]}>
      <WorkspaceEnvironmentsPage />
    </MemoryRouter>,
  );
}

describe("WorkspaceEnvironmentsPage — deleting an environment", () => {
  beforeEach(() => {
    vi.mocked(apiweave.workspaces.list).mockResolvedValue([
      {
        workspaceId: "ws-1",
        slug: "personal",
        name: "Personal",
        description: null,
        isPersonal: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
    vi.mocked(apiweave.environments.list).mockResolvedValue({
      items: [staging],
      total: 1,
    });
    vi.mocked(apiweave.environments.delete).mockResolvedValue(null);
    vi.mocked(apiweave.workflows.list).mockResolvedValue({
      items: [],
      total: 0,
    });

    useEnvironmentStore.setState({
      environments: [staging],
      loadedWorkspaceId: "ws-1",
      isLoading: false,
      fetchEnvironments: async () => undefined,
    });
  });

  it("asks before deleting, and Cancel leaves the environment alone", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Delete Staging" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete Staging?")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(apiweave.environments.delete).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("deletes the environment when the dialog is confirmed", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Delete Staging" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(apiweave.environments.delete).toHaveBeenCalledWith(
        "ws-1",
        "env-staging",
      ),
    );
  });

  it("keeps an open form's draft while the records are reloaded", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/?edit=env-staging"]}>
        <WorkspaceEnvironmentsPage />
      </MemoryRouter>,
    );
    await user.type(await screen.findByDisplayValue("Staging"), " two");

    // A branch switch imports the records under the open form.
    // Left loading, so that the page is seen as it is meanwhile.
    vi.mocked(apiweave.workspaces.list).mockReturnValue(new Promise(() => {}));
    act(() => void reloadRecords());

    expect(screen.getByDisplayValue("Staging two")).toBeInTheDocument();
  });

  it("does not save over an environment that changed since the form opened", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/?edit=env-staging"]}>
        <WorkspaceEnvironmentsPage />
      </MemoryRouter>,
    );
    await user.type(await screen.findByDisplayValue("Staging"), " two");

    // Another branch's copy takes its place.
    vi.mocked(apiweave.environments.list).mockResolvedValue({
      items: [{ ...staging, description: "From main" }],
      total: 1,
    });
    await act(async () => reloadRecords());
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText(/changed since you opened it, so nothing was saved/),
    ).toBeInTheDocument();
    expect(apiweave.environments.update).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Staging two")).toBeInTheDocument();

    // The details are of the environment as it is now.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // In the list and in the details.
    expect(screen.getAllByText("From main")).toHaveLength(2);
  });

  it("does not offer a delete it would refuse for the default environment", async () => {
    const production = {
      ...staging,
      environmentId: "env-prod",
      name: "Production",
      isDefault: true,
    };
    vi.mocked(apiweave.environments.list).mockResolvedValue({
      items: [production],
      total: 1,
    });
    useEnvironmentStore.setState({ environments: [production] });
    const user = userEvent.setup();
    renderPage();

    const trigger = await screen.findByRole("button", {
      name: "Production is the default environment and cannot be deleted",
    });
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    await user.click(trigger);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(apiweave.environments.delete).not.toHaveBeenCalled();
  });
});

describe("WorkspaceEnvironmentsPage — setting the default environment", () => {
  const production: ScopedEnvironment = {
    ...staging,
    environmentId: "env-prod",
    name: "Production",
    isDefault: true,
  };

  beforeEach(() => {
    vi.mocked(apiweave.workspaces.list).mockResolvedValue([
      {
        workspaceId: "ws-1",
        slug: "personal",
        name: "Personal",
        description: null,
        isPersonal: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
    vi.mocked(apiweave.environments.list).mockResolvedValue({
      items: [production, staging],
      total: 2,
    });
    vi.mocked(apiweave.environments.setDefault).mockReset();
    useEnvironmentStore.setState({
      environments: [production, staging],
      loadedWorkspaceId: "ws-1",
      isLoading: false,
      fetchEnvironments: async () => undefined,
    });
  });

  it("offers Set as default on every environment except the current default", async () => {
    renderPage();

    expect(
      await screen.findByRole("button", { name: "Set Staging as default" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Set Production as default" }),
    ).toBeNull();
  });

  it("makes the chosen environment the default in the active workspace and reloads the list", async () => {
    // The server's state moves with the call, so the reload reads the new flag.
    let moved = false;
    vi.mocked(apiweave.environments.setDefault).mockImplementation(() => {
      moved = true;
      return Promise.resolve({ ...staging, isDefault: true } as never);
    });
    vi.mocked(apiweave.environments.list).mockImplementation(() =>
      Promise.resolve({
        items: [
          { ...production, isDefault: !moved },
          { ...staging, isDefault: moved },
        ],
        total: 2,
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Set Staging as default" }),
    );

    await waitFor(() =>
      expect(apiweave.environments.setDefault).toHaveBeenCalledWith(
        "ws-1",
        "env-staging",
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Set Production as default" }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Set Staging as default" }),
    ).toBeNull();
  });

  it("shows the server's refusal instead of moving the badge", async () => {
    vi.mocked(apiweave.environments.setDefault).mockRejectedValue(
      new Error("environment env-staging not found"),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Set Staging as default" }),
    );

    expect(
      await screen.findByText("environment env-staging not found"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Set Production as default" }),
    ).toBeNull();
  });
});
