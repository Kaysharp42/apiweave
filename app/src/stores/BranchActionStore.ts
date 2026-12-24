import { create } from "zustand";
import { toast } from "sonner";
import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal";
import { git } from "../utils/apiweaveClient";
import { errorText } from "../utils/gitRemote";
import { settleWorkspaceTabs } from "../utils/confirmCloseWorkspaceTabs";
import { withoutKey } from "../utils/withoutKey";
import type { BranchAction, BranchActionState, BranchOutcome } from "../types";

/** What an action left: the store's changes, and whether unsaved tabs may be replaced. */
type Ended = Partial<Pick<BranchActionState, "conflict">> & {
  readonly refusal?: GitBranchRefusal;
  readonly error?: string;
  readonly notice?: string;
  readonly changedContent?: boolean;
};

async function perform(action: BranchAction): Promise<Ended> {
  const { kind, workspaceId, branch, baseBranch, identity } = action;
  const author = identity === undefined ? undefined : { identity };
  switch (kind) {
    case "merge": {
      const result = await git.mergeIntoBase(workspaceId, {
        deleteBranch: action.deleteBranch ?? false,
        fingerprint: action.fingerprint ?? "",
        ...author,
      });
      if (!result.ok) return { refusal: result };
      toast.success(`Merged into ${baseBranch}`, {
        description: result.deleted
          ? `${branch} was merged and deleted.`
          : `${branch} was merged.`,
      });
      if (result.notice === null) return {};
      toast.warning(result.notice, { duration: 10_000 });
      // The branch is merged now, so the review is taken as it is.
      return { notice: result.notice, changedContent: true };
    }
    case "update": {
      const result = await git.updateFromBase(workspaceId, author);
      if (!result.ok) return { refusal: result };
      if (result.status.state === "merging") return { conflict: result.status };
      toast.success(`${branch} is up to date with ${baseBranch}`);
      return { changedContent: true };
    }
    case "pullRequest": {
      const result = await git.pullRequestPage(workspaceId, author);
      if (!result.ok) return { refusal: result };
      toast.success("Pull request page opened in your browser");
      return {};
    }
    case "sync": {
      const status = await git.syncNow(workspaceId, author);
      if (status.state === "merging") return { conflict: status };
      // A sync reports a missing author in the status, not as a refusal.
      if (status.lastError?.code === "identity_missing")
        return {
          refusal: {
            ok: false,
            code: "author_needed",
            message: "Git doesn't know who you are yet. Add your name and email to sync.",
          },
        };
      // What it brought in stays, so the review is taken as it is.
      if (status.lastError !== null)
        return { error: status.lastError.message, changedContent: true };
      return { changedContent: true };
    }
    case "openBase":
      await git.switchBranch(workspaceId, baseBranch);
      return {};
  }
}

/**
 * The calls on the open branch, held here so that one keeps its progress and
 * its answer when the switcher closes or the review page is left.
 */
const useBranchActionStore = create<BranchActionState>()((set, get) => ({
  running: {},
  outcomes: {},
  finished: 0,
  accepted: {},
  reviewing: null,
  conflict: null,
  deleting: null,
  returnTo: null,
  queued: null,
  run: async (action) => {
    const { workspaceId } = action;
    if (get().running[workspaceId] !== undefined) return;
    set((state) => ({
      running: { ...state.running, [workspaceId]: action },
      outcomes: withoutKey(state.outcomes, workspaceId),
    }));
    let ended: Ended = {};
    try {
      const edits = await settleWorkspaceTabs(workspaceId, "reviewing");
      if (edits === null) return;
      try {
        ended = await perform(action);
      } catch (error) {
        ended = { error: errorText(error) };
      }
      if (ended.refusal === undefined && ended.error === undefined)
        await edits.discard();
      else edits.keep();
    } catch (error) {
      ended = { error: errorText(error) };
    } finally {
      const { conflict, refusal, error, notice, changedContent } = ended;
      const said = refusal?.message ?? error;
      // Its review page says it in place; anywhere else it would be lost.
      if (said !== undefined && get().reviewing !== workspaceId)
        toast.error(said);
      const outcome: BranchOutcome | null =
        said === undefined && notice === undefined
          ? null
          : {
              workspaceId,
              branch: action.branch,
              kind: action.kind,
              ...(refusal === undefined ? {} : { refusal }),
              ...(error === undefined ? {} : { error }),
              ...(notice === undefined ? {} : { notice }),
            };
      set((state) => ({
        running: withoutKey(state.running, workspaceId),
        outcomes:
          outcome === null
            ? state.outcomes
            : { ...state.outcomes, [workspaceId]: outcome },
        finished: state.finished + 1,
        accepted: changedContent
          ? {
              ...state.accepted,
              [workspaceId]: (state.accepted[workspaceId] ?? 0) + 1,
            }
          : state.accepted,
        // A view already open keeps its place; the other waits in its workspace.
        conflict: state.conflict ?? conflict ?? null,
      }));
    }
  },
}));

export default useBranchActionStore;

/** Drop what a workspace's last action said: it is read, or out of date. */
export function forgetOutcome(workspaceId: string): void {
  useBranchActionStore.setState(({ outcomes }) => ({
    outcomes: withoutKey(outcomes, workspaceId),
  }));
}
