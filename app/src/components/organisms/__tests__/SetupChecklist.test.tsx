// @vitest-environment jsdom
import "../../../__tests__/setup";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { gitMock, mcpMock } = vi.hoisted(() => ({
  gitMock: { isAvailable: () => true, listAccounts: vi.fn(), status: vi.fn(), onStatusChanged: () => () => undefined },
  mcpMock: { isAvailable: () => true, getStatus: vi.fn(), listAgentConnections: vi.fn() },
}));

vi.mock("../../../utils/apiweaveClient", () => ({ git: gitMock, mcp: mcpMock }));
vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ currentWorkspace: { workspaceId: "ws-1", slug: "shop", name: "Shop" }, currentOrg: null }),
}));

import { SettingsReturnLink } from "../../molecules/SettingsReturnLink";
import { SetupChecklist } from "../SetupChecklist";

const gitStatus = (extra: object) => ({
  workspaceId: "ws-1",
  tracked: true,
  mode: "auto",
  remoteUrl: null,
  state: "idle",
  lastError: null,
  readOnly: false,
  incoming: 0,
  outgoing: 0,
  uncommitted: false,
  unrelatedHistory: false,
  ...extra,
});

const cli = (command: "gh" | "glab", missing: boolean) => ({ provider: command === "gh" ? "github" : "gitlab", command, missing, version: null, problem: null });

function renderChecklist() {
  return render(
    <MemoryRouter initialEntries={["/personal/shop/home"]}>
      <Routes>
        <Route path="/:orgSlug/:workspaceSlug/home" element={<SetupChecklist />} />
        <Route path="/:orgSlug/:workspaceSlug/settings/:section" element={<SettingsReturnLink />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mcpMock.getStatus.mockResolvedValue({ running: false });
  gitMock.listAccounts.mockResolvedValue({ accounts: [], clis: [cli("gh", false), cli("glab", true)] });
  gitMock.status.mockResolvedValue(gitStatus({ tracked: false }));
});

afterEach(cleanup);

describe("SetupChecklist", () => {
  it.each([
    {
      when: "nothing is set up",
      running: false,
      clients: [],
      accounts: [],
      status: { tracked: false },
      shows: ["Server off", "Not signed in · glab not installed", "Local only"],
    },
    {
      when: "the server has no client and history is local",
      running: true,
      clients: [{ state: "outdated" }],
      accounts: [{ login: "octo", problem: "token expired" }],
      status: {},
      shows: ["Server on · no client configured", "Sign-in needs attention", "Tracked locally"],
    },
    {
      when: "everything is set up",
      running: true,
      clients: [{ state: "connected" }, { state: "not-connected" }],
      accounts: [{ login: "octo", problem: null }],
      status: { remoteUrl: "https://github.com/octo/tests.git" },
      shows: ["1 client configured", "Signed in as octo", "Synced"],
    },
  ])("says where each step stands when $when", async ({ running, clients, accounts, status, shows }) => {
    mcpMock.getStatus.mockResolvedValue({ running });
    mcpMock.listAgentConnections.mockResolvedValue({ clients });
    gitMock.listAccounts.mockResolvedValue({ accounts, clis: [cli("gh", false), cli("glab", true)] });
    gitMock.status.mockResolvedValue(gitStatus(status));
    renderChecklist();

    for (const text of ["Follow system", ...shows]) expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("opens a step's page with a way back that returns focus to its row", async () => {
    const user = userEvent.setup();
    renderChecklist();

    await user.click(screen.getByRole("button", { name: "Git accounts" }));
    await user.click(screen.getByRole("button", { name: "Back to setup" }));

    expect(screen.getByRole("button", { name: "Git accounts" })).toHaveFocus();
  });
});
