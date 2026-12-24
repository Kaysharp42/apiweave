import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BranchReviewResult } from "@shared/types/BranchReviewResult";
import { useBranchReview } from "../useBranchReview";
import useBranchActionStore from "../../stores/BranchActionStore";
import { installGitBridge, trackedStatus } from "../../__tests__/gitFixtures";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A branch whose content is `current.fingerprint`, listing `current.paths`. */
function installReview(state: "idle" | "merging" = "idle") {
  const current = { fingerprint: "a", paths: ["workflows/one.json"], behind: 0 };
  vi.stubGlobal("__APIWEAVE_IPC__", {
    invoke: async () => ({ ok: true, data: { items: [], total: 0 } }),
  });
  const git = installGitBridge(trackedStatus({ branch: "feat", state }), {
    branchReview: vi.fn(
      async (): Promise<BranchReviewResult> => ({
        ok: true,
        review: {
          workspaceId: "ws-1",
          branch: "feat",
          baseBranch: "main",
          fingerprint: current.fingerprint,
          changes: current.paths.map((path) => ({
            kind: "workflow",
            change: "changed",
            name: path,
            path,
            recordId: null,
            lastRun: null,
          })),
          files: [],
          secrets: [],
          behind: current.behind,
          canMerge: true,
          merged: false,
          upgradesBase: false,
        },
      }),
    ),
  });
  const hook = renderHook(() =>
    useBranchReview("ws-1", true, state === "merging"),
  );
  return { ...git, current, hook };
}

const next = (current: { fingerprint: string; paths: string[] }) => {
  current.fingerprint = "b";
  current.paths = [...current.paths, "workflows/two.json"];
};

describe("useBranchReview", () => {
  it("keeps a changed review waiting when another workspace's action ends", async () => {
    const { current, push, hook } = installReview();
    await waitFor(() => expect(hook.result.current.shown).not.toBeNull());
    next(current);
    act(() => push(trackedStatus({ branch: "feat" })));
    await waitFor(() => expect(hook.result.current.changed).toBe("entries"));

    await act(() =>
      useBranchActionStore.getState().run({
        kind: "update",
        workspaceId: "ws-2",
        branch: "other",
        baseBranch: "main",
      }),
    );

    await waitFor(() => expect(hook.result.current.changed).toBe("entries"));
    expect(hook.result.current.shown?.review.fingerprint).toBe("a");
  });

  it("shows at once that main moved on, since no merge is offered until the update", async () => {
    const { current, push, hook } = installReview();
    await waitFor(() => expect(hook.result.current.refreshing).toBe(false));
    current.fingerprint = "b";
    current.behind = 2;

    act(() => push(trackedStatus({ branch: "feat" })));

    await waitFor(() =>
      expect(hook.result.current.shown?.review.behind).toBe(2),
    );
    expect(hook.result.current.changed).toBeNull();
  });

  it("takes a resolved merge's result and marks what is new, but not one still waiting", async () => {
    const { current, push, hook } = installReview("merging");
    await waitFor(() => expect(hook.result.current.shown).not.toBeNull());
    next(current);

    act(() => push(trackedStatus({ branch: "feat", state: "merging" })));
    await waitFor(() => expect(hook.result.current.changed).toBe("entries"));

    act(() => push(trackedStatus({ branch: "feat" })));
    await waitFor(() =>
      expect(hook.result.current.shown?.review.fingerprint).toBe("b"),
    );
    expect(hook.result.current.changed).toBeNull();
    expect(hook.result.current.marks.get("workflows/two.json")).toBe("new");
  });
});
