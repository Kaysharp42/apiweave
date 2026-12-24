import { create } from "zustand";
import { git } from "../utils/apiweaveClient";
import type { LeaveBranchQuestion } from "../types";

/** How long the app is given to say whether an agent is working. */
const ANSWER_WITHIN_MS = 2000;

let resolveQuestion: ((leave: boolean) => void) | null = null;

const useLeaveBranchStore = create<{
  /** Kept once answered, so the dialog can close without emptying. */
  question: LeaveBranchQuestion | null;
  open: boolean;
  answer: (leave: boolean) => void;
}>()((set) => ({
  question: null,
  open: false,
  answer: (leave) => {
    const resolve = resolveQuestion;
    resolveQuestion = null;
    set({ open: false });
    resolve?.(leave);
  },
}));

export default useLeaveBranchStore;

async function agentAtWork(workspaceId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      git.agentAtWork(workspaceId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ANSWER_WITHIN_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether the user may leave `branch` for `target`: asked of them only while an
 * agent is working on it. Comes before the unsaved-edits question, on every way
 * the user changes the open branch.
 */
export async function confirmLeaveBranch(
  workspaceId: string,
  branch: string,
  target: string,
  { merging = false, deleting = false } = {},
): Promise<boolean> {
  const work = await agentAtWork(workspaceId);
  if (work === null) return true;
  // One question at a time: a second supersedes the first.
  resolveQuestion?.(false);
  return new Promise((resolve) => {
    // The branch changing underneath answers it: there is nothing left to leave.
    const unsubscribe = git.onStatusChanged((status) => {
      if (status.workspaceId === workspaceId && status.branch !== branch)
        useLeaveBranchStore.getState().answer(false);
    });
    resolveQuestion = (leave) => {
      unsubscribe();
      resolve(leave);
    };
    useLeaveBranchStore.setState({
      question: { work, branch, target, merging, deleting },
      open: true,
    });
  });
}
