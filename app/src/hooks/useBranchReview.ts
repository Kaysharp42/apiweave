import { useCallback, useEffect, useRef, useState } from "react";
import useBranchActionStore, {
  forgetOutcome,
} from "../stores/BranchActionStore";
import useAgentWriteRefresh from "./useAgentWriteRefresh";
import { apiweave, git } from "../utils/apiweaveClient";
import { errorText } from "../utils/gitRemote";
import { changedSinceShown, listsDiffer } from "../utils/changedSinceShown";
import type { BranchReviewFeed, LoadedBranchReview } from "../types";

interface View {
  readonly shown: LoadedBranchReview | null;
  readonly pending: LoadedBranchReview | null;
  readonly marks: BranchReviewFeed["marks"];
}

const NOTHING: View = { shown: null, pending: null, marks: new Map() };

async function load(
  workspaceId: string,
  refresh: boolean,
): Promise<LoadedBranchReview> {
  const result = await git.branchReview(workspaceId, refresh);
  if (!result.ok) throw new Error(result.message);
  const [workflows, projects] = await Promise.all([
    apiweave.workflows.listItems(workspaceId, true),
    apiweave.projects.list(workspaceId),
  ]);
  return {
    review: result.review,
    workflows: new Map(workflows.items.map((item) => [item.workflowId, item])),
    projects: projects.items,
  };
}

/**
 * The open branch's review: what was last fetched at once, then the remote's,
 * then again whenever the workspace changes. A review of other content never
 * replaces the one on screen by itself, because a merge takes the content of
 * the one on screen: it waits for `showChanges`. Two exceptions are shown at
 * once: the user's own update or resolved merge, with what it brought marked,
 * and the main branch having moved on, when there is no merging before an update.
 * Call with `ready` once unsaved edits are settled, and `merging` while a
 * merge waits.
 */
export function useBranchReview(
  workspaceId: string,
  ready: boolean,
  merging: boolean,
): BranchReviewFeed {
  const [view, setView] = useState<View>(NOTHING);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [tick, setTick] = useState(0);
  const finished = useBranchActionStore((state) => state.finished);
  const latest = useRef(0);
  const accepted = useRef(
    useBranchActionStore.getState().accepted[workspaceId] ?? 0,
  );
  const wasMerging = useRef(merging);
  const mergeEnded = useRef(false);
  const fetched = useRef(false);

  const reload = useCallback(() => setTick((count) => count + 1), []);

  useEffect(() => {
    if (!ready) return;
    const request = ++latest.current;
    /** Whether the answer was used: a later read supersedes it. */
    const read = async (refresh: boolean): Promise<boolean> => {
      try {
        const next = await load(workspaceId, refresh);
        if (request !== latest.current) return false;
        const now =
          useBranchActionStore.getState().accepted[workspaceId] ?? 0;
        const take = now !== accepted.current || mergeEnded.current;
        accepted.current = now;
        // What was said before a merge ended is about content it replaced.
        if (mergeEnded.current) forgetOutcome(workspaceId);
        mergeEnded.current = false;
        setError(null);
        setView((current) => {
          if (current.shown === null)
            return { shown: next, pending: null, marks: current.marks };
          if (take)
            return {
              shown: next,
              pending: null,
              marks: changedSinceShown(current.shown, next),
            };
          // Only the main branch moved: the same list, and Merge gives way to Update.
          const onlyBehind =
            current.pending === null &&
            next.review.behind > current.shown.review.behind &&
            !listsDiffer(current.shown, next);
          return onlyBehind ||
            current.shown.review.fingerprint === next.review.fingerprint
            ? { shown: next, pending: null, marks: current.marks }
            : { ...current, pending: next };
        });
        return true;
      } catch (reason) {
        if (request === latest.current) setError(errorText(reason));
        return false;
      }
    };
    void (async () => {
      await read(false);
      // Asked until one answer is used; later reads show what was fetched since.
      if (!fetched.current && request === latest.current)
        fetched.current = await read(true);
      if (request === latest.current) setRefreshing(false);
    })();
  }, [workspaceId, ready, tick, finished]);

  useEffect(
    () =>
      git.onStatusChanged((status) => {
        if (status.workspaceId !== workspaceId) return;
        // Only the user resolves or cancels a merge, from wherever it was opened.
        if (wasMerging.current && status.state !== "merging")
          mergeEnded.current = true;
        wasMerging.current = status.state === "merging";
        reload();
      }),
    [workspaceId, reload],
  );
  useAgentWriteRefresh(
    ["workflows", "assertions", "projects", "environments", "nodePresets", "secrets"],
    reload,
  );

  return {
    shown: view.shown,
    changed:
      view.shown === null || view.pending === null
        ? null
        : listsDiffer(view.shown, view.pending)
          ? "entries"
          : "moved",
    marks: view.marks,
    error,
    refreshing,
    showChanges: () =>
      setView((current) =>
        current.shown === null || current.pending === null
          ? current
          : {
              shown: current.pending,
              pending: null,
              marks: changedSinceShown(current.shown, current.pending),
            },
      ),
    retry: reload,
  };
}
