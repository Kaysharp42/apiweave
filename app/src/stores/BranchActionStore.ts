import { create } from "zustand";
import { toast } from "sonner";
import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal";
import type { GitIdentity } from "@shared/types/GitIdentity";
import { git } from "../utils/apiweaveClient";
import { errorText } from "../utils/gitRemote";
import { confirmLeaveBranch } from "./LeaveBranchStore";
import { settleWorkspaceTabs } from "../utils/confirmCloseWorkspaceTabs";
import { withoutKey } from "../utils/withoutKey";
import type {
  BranchAction,
  BranchActionKind,
  BranchActionState,
  BranchOutcome,
} from "../types";

/** What an action left: the store's changes, and whether unsaved tabs may be replaced. */
type Ended = Partial<Pick<BranchActionState, "conflict">> & {
  readonly refusal?: GitBranchRefusal;
  readonly error?: string;
  readonly notice?: string;
  readonly changedContent?: boolean;
};

type Perform = (
  action: BranchAction,
  author: { readonly identity: GitIdentity } | undefined,
) => Promise<Ended>;

const merge: Perform = async (action, author) => {
  const { workspaceId, branch, baseBranch } = action;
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
};

const update: Perform = async ({ workspaceId, branch, baseBranch }, author) => {
  const result = await git.updateFromBase(workspaceId, author);
  if (!result.ok) return { refusal: result };
  if (result.status.state === "merging") return { conflict: result.status };
  toast.success(`${branch} is up to date with ${baseBranch}`);
  return { changedContent: true };
};

const pullRequest: Perform = async ({ workspaceId }, author) => {
  const result = await git.pullRequestPage(workspaceId, author);
  if (!result.ok) return { refusal: result };
  toast.success("Pull request page opened in your browser");
  return {};
};

const sync: Perform = async ({ workspaceId }, author) => {
  const status = await git.syncNow(workspaceId, author);
  if (status.state === "merging") return { conflict: status };
  // A sync reports a missing author in the status, not as a refusal.
  if (status.lastError?.code === "identity_missing")
    return {
      refusal: {
        ok: false,
        code: "author_needed",
        message:
          "Git doesn't know who you are yet. Add your name and email to sync.",
      },
    };
  // What it brought in stays, so the review is taken as it is.
  if (status.lastError !== null)
    return { error: status.lastError.message, changedContent: true };
  return { changedContent: true };
};

const openBase: Perform = async ({ workspaceId, baseBranch }) => {
  await git.switchBranch(workspaceId, baseBranch);
  return {};
};

const PERFORM: Readonly<Record<BranchActionKind, Perform>> = {
  merge,
  update,
  pullRequest,
  sync,
  openBase,
};

/** Whether the action may run: two of them leave the branch for the main one. */
async function mayRun({
  workspaceId,
  branch,
  baseBranch,
  kind,
  deleteBranch,
}: BranchAction): Promise<boolean> {
  if (kind !== "merge" && kind !== "openBase") return true;
  return confirmLeaveBranch(workspaceId, branch, baseBranch, {
    merging: kind === "merge",
    deleting: deleteBranch === true,
  });
}

function perform(action: BranchAction): Promise<Ended> {
  const { identity } = action;
  return PERFORM[action.kind](
    action,
    identity === undefined ? undefined : { identity },
  );
}

/** What the review page is to say about an action, or null for nothing. */
function outcomeOf(
  { workspaceId, branch, kind }: BranchAction,
  { refusal, error, notice }: Ended,
): BranchOutcome | null {
  if ((refusal ?? error ?? notice) === undefined) return null;
  return {
    workspaceId,
    branch,
    kind,
    ...(refusal === undefined ? {} : { refusal }),
    ...(error === undefined ? {} : { error }),
    ...(notice === undefined ? {} : { notice }),
  };
}

/** A refusal or failure as a toast, unless the workspace's review page is up to say it in place. */
function sayElsewhere(
  { refusal, error }: Ended,
  onReviewPage: boolean,
): void {
  const said = refusal?.message ?? error;
  if (said !== undefined && !onReviewPage) toast.error(said);
}

/** The store once an action has ended, however it went. */
function settled(
  state: BranchActionState,
  action: BranchAction,
  ended: Ended,
): Partial<BranchActionState> {
  const { workspaceId } = action;
  const { conflict, changedContent } = ended;
  const outcome = outcomeOf(action, ended);
  return {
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
  };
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
      if (!(await mayRun(action))) return;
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
      sayElsewhere(ended, get().reviewing === workspaceId);
      set((state) => settled(state, action, ended));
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
