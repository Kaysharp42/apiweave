import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import useBranchActionStore, {
  forgetOutcome,
} from "../stores/BranchActionStore";
import { settleWorkspaceTabs } from "../utils/confirmCloseWorkspaceTabs";

/**
 * A visit to the review page: it says there what actions answer, and it first
 * settles unsaved canvas edits, as the review reads the database. True once it
 * may be read; cancelling the question leaves the page.
 */
export function useReviewSession(workspaceId: string): boolean {
  const navigate = useNavigate();
  const { orgSlug, workspaceSlug } = useParams();
  const [ready, setReady] = useState(false);

  // What was said here is not said again on the next visit.
  useEffect(() => {
    useBranchActionStore.setState({ reviewing: workspaceId });
    return () => {
      useBranchActionStore.setState({ reviewing: null });
      forgetOutcome(workspaceId);
    };
  }, [workspaceId]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const edits = await settleWorkspaceTabs(workspaceId, "reviewing");
      if (!live) return;
      if (edits === null) {
        useBranchActionStore.setState({ queued: null });
        navigate(`/${orgSlug}/${workspaceSlug}/workflows`);
        return;
      }
      await edits.discard();
      if (live) setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [workspaceId, navigate, orgSlug, workspaceSlug]);

  return ready;
}
