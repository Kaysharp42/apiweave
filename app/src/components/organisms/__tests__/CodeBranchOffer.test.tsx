import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import type { CodeFolder } from "@shared/types/CodeFolder";
import { useCodeBranchOffer } from "../../../hooks/useCodeBranchOffer";
import { withdraw } from "../../../stores/codeBranchOffers";
import useWorkspaceSwitcherStore from "../../../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../../../stores/BranchActionStore";
import useCodeFolderStore from "../../../stores/CodeFolderStore";
import { installGitBridge, trackedStatus } from "../../../__tests__/gitFixtures";

const SHOP = { workspaceId: "ws-1", name: "Shop API" };
const OTHER = { workspaceId: "ws-2", name: "Billing" };
let current = SHOP;
vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    availableWorkspaces: [SHOP, OTHER],
    currentWorkspace: current,
  }),
}));

Element.prototype.setPointerCapture ??= () => undefined;

function Harness() {
  useCodeBranchOffer();
  return <Toaster closeButton />;
}

const open = (branch: string): void =>
  act(() =>
    useWorkspaceSwitcherStore.setState({
      statuses: new Map([["ws-1", trackedStatus({ branch })]]),
    }),
  );

/** Long enough for Sonner to put a toast up or take one down. */
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));

const branches = (...names: string[]) =>
  names.map((name) => ({
    name,
    local: true,
    lastAuthor: "",
    lastCommitAt: "",
  }));

/** The window with the code folder on `code`, and a way to move it. */
function setup(code: string, remoteOnly: string[] = []) {
  let folder: CodeFolder = {
    folder: "/code/shop-api",
    branch: code,
    onMain: false,
    problem: null,
  };
  const codeFolder = vi.fn(async () => ({ ...folder }));
  const listBranches = vi.fn(async (_id: string, refresh?: boolean) =>
    branches("main", "feat/a", ...(refresh ? remoteOnly : [])),
  );
  const { bridge } = installGitBridge(trackedStatus(), {
    codeFolder,
    listBranches,
  });
  open("main");
  const view = render(<Harness />);
  /** The code folder changes on disk; nothing has read it yet. */
  const change = (patch: Partial<CodeFolder>): void => {
    folder = { ...folder, ...patch };
  };
  /** The window getting focus reads the folder again. */
  const move = async (patch: Partial<CodeFolder>): Promise<void> => {
    // A read under way would answer for the focus.
    await act(async () => {});
    change(patch);
    const before = codeFolder.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() =>
      expect(codeFolder.mock.calls.length).toBeGreaterThan(before),
    );
    await settle();
  };
  return { bridge, listBranches, change, move, view };
}

const offered = (branch: string) =>
  screen.queryByText(`Your code is on ${branch}`);
const gone = (branch: string) =>
  waitFor(() => expect(offered(branch)).toBeNull());

afterEach(() => {
  act(() => {
    // Offers live outside React.
    withdraw("ws-1");
    toast.dismiss();
  });
  current = SHOP;
  localStorage.clear();
  useCodeFolderStore.setState({ folders: new Map() });
  useBranchActionStore.setState({ running: {}, returnTo: null });
  useWorkspaceSwitcherStore.setState({
    view: { kind: "closed" },
    statuses: new Map(),
  });
  vi.unstubAllGlobals();
});

describe("the offer to follow the code's branch", () => {
  it("is made once per code branch, and again when the code moves", async () => {
    const user = userEvent.setup();
    const { move } = setup("feat/a");
    await screen.findByRole("button", { name: "Switch to feat/a" });

    await user.click(screen.getByRole("button", { name: "Close toast" }));
    await gone("feat/a");
    await move({});
    expect(offered("feat/a")).toBeNull();

    await move({ branch: "feat/b" });
    await user.click(
      await screen.findByRole("button", { name: "New branch…" }),
    );
    await waitFor(() =>
      expect(useWorkspaceSwitcherStore.getState().view).toEqual({
        kind: "newBranch",
        workspaceId: "ws-1",
        name: "feat/b",
        from: "main",
      }),
    );
    // A cancelled dialog leaves the offer to try again.
    expect(offered("feat/b")).not.toBeNull();
  });

  it("is made again for another code folder on the same branch", async () => {
    const user = userEvent.setup();
    const { bridge, change, move } = setup("feat/a");
    await user.click(await screen.findByRole("button", { name: "Close toast" }));
    await gone("feat/a");

    const other = { folder: "/code/other" };
    vi.mocked(bridge.chooseCodeFolder).mockResolvedValueOnce({
      ...other,
      branch: "feat/a",
      onMain: false,
      problem: null,
    });
    change(other);
    await act(() => useCodeFolderStore.getState().choose("ws-1"));
    await move({});
    expect(offered("feat/a")).not.toBeNull();
  });

  it("switches to the workspace's spelling of a branch that differs in case", async () => {
    const user = userEvent.setup();
    const { bridge, move } = setup("Feat/A");

    await user.click(
      await screen.findByRole("button", { name: "Switch to feat/a" }),
    );
    await waitFor(() =>
      expect(bridge.switchBranch).toHaveBeenCalledWith("ws-1", "feat/a"),
    );
    // The two now match: nothing more is offered.
    open("feat/a");
    await move({});
    expect(offered("Feat/A")).toBeNull();
  });

  it("offers the review when the code is back on main before the branch is merged", async () => {
    const user = userEvent.setup();
    const { listBranches, move } = setup("feat/a");
    open("feat/a");
    await gone("feat/a");

    listBranches.mockImplementation(async () => [
      ...branches("main"),
      { ...branches("feat/a")[0]!, merged: true },
    ]);
    await move({ branch: "trunk", onMain: true });
    expect(
      await screen.findByRole("button", { name: "Switch to main" }),
    ).toBeInTheDocument();

    await move({ branch: "feat/a", onMain: false });
    listBranches.mockImplementation(async () => branches("main", "feat/a"));
    await move({ branch: "trunk", onMain: true });
    expect(screen.getByText("Your code is back on trunk")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review and merge" }));
    await waitFor(() =>
      expect(useBranchActionStore.getState().returnTo).toBe("ws-1"),
    );
  });

  it("keeps an unlink over a read that began before it", async () => {
    let answer: (folder: CodeFolder) => void = () => undefined;
    const { bridge } = installGitBridge(trackedStatus(), {
      codeFolder: vi.fn(
        () => new Promise<CodeFolder>((resolve) => (answer = resolve)),
      ),
    });
    const { read, unlink } = useCodeFolderStore.getState();

    const reading = read("ws-1");
    await unlink("ws-1");
    answer({ folder: "/code/shop-api", branch: "main", onMain: true, problem: null });

    expect(await reading).toBeNull();
    expect(useCodeFolderStore.getState().folders.get("ws-1")).toBeNull();
    expect(bridge.clearCodeFolder).toHaveBeenCalledWith("ws-1");
  });

  it("is withdrawn on a match, pairs the main branches and ignores a detached HEAD", async () => {
    const { move } = setup("feat/a");
    await screen.findByText("Your code is on feat/a");

    await move({ branch: null });
    expect(offered("feat/a")).not.toBeNull();
    // Nor does a folder that cannot be read for a moment.
    await move({ problem: "missing" });
    expect(offered("feat/a")).not.toBeNull();
    await move({ problem: null, branch: "feat/a" });
    expect(offered("feat/a")).not.toBeNull();

    open("feat/a");
    await gone("feat/a");
    // Switching away by hand does not bring it back.
    open("main");
    await move({});
    expect(offered("feat/a")).toBeNull();

    await move({ branch: "trunk", onMain: true });
    expect(offered("trunk")).toBeNull();
    open("feat/a");
    await move({});
    expect(offered("trunk")).toBeNull();
  });

  it("does not switch to a branch the code has left", async () => {
    const user = userEvent.setup();
    const { bridge, change } = setup("feat/a");
    const button = await screen.findByRole("button", {
      name: "Switch to feat/a",
    });

    change({ branch: "feat/c" });
    await user.click(button);
    await gone("feat/a");
    expect(bridge.switchBranch).not.toHaveBeenCalled();
  });

  it("renames the button when the remote has the branch", async () => {
    setup("feat/far", ["feat/far"]);

    expect(
      await screen.findByRole("button", { name: "Switch to feat/far" }),
    ).toBeInTheDocument();
  });

  it("switches to a branch only the remote has, asked again on the click", async () => {
    const user = userEvent.setup();
    const { bridge, listBranches } = setup("feat/far", ["feat/far"]);
    // Offline while the offer goes up.
    listBranches
      .mockImplementationOnce(async () => branches("main"))
      .mockRejectedValueOnce(new Error("offline"));

    await user.click(
      await screen.findByRole("button", { name: "New branch…" }),
    );
    await waitFor(() =>
      expect(bridge.switchBranch).toHaveBeenCalledWith("ws-1", "feat/far"),
    );
    expect(useWorkspaceSwitcherStore.getState().view).toEqual({
      kind: "closed",
    });
  });

  it("belongs to the open workspace, and returns with it", async () => {
    const { view } = setup("feat/a");
    await screen.findByText("Your code is on feat/a");

    current = OTHER;
    view.rerender(<Harness />);
    await gone("feat/a");

    current = SHOP;
    view.rerender(<Harness />);
    expect(
      await screen.findByText("Your code is on feat/a"),
    ).toBeInTheDocument();
  });

  it("stands aside while a branch action runs, and returns", async () => {
    const { listBranches } = setup("feat/a");
    await screen.findByText("Your code is on feat/a");
    const run = (running: boolean) =>
      act(() =>
        useBranchActionStore.setState({
          running: running ? ({ "ws-1": "merge" } as never) : {},
        }),
      );

    run(true);
    await gone("feat/a");
    // One that starts while the branches are read holds the offer back too.
    let answer: () => void = () => undefined;
    listBranches.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(branches("main", "feat/a"));
        }),
    );
    run(false);
    await waitFor(() => expect(listBranches).toHaveBeenCalledTimes(2));
    run(true);
    await act(async () => answer());
    await settle();
    expect(offered("feat/a")).toBeNull();

    run(false);
    expect(
      await screen.findByText("Your code is on feat/a"),
    ).toBeInTheDocument();
  });
});
