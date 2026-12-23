import { deriveRunViewFacts, runViewNotice } from "../utils/runViewFacts";
import { useRunHistory } from "./useRunHistory";
import { useRunRecord } from "./useRunRecord";
import {
  useCanvasRunSignals,
  useFollowLiveRun,
  useRunsPanelActions,
  useRunsPanelFocus,
  useRunViewTarget,
  useStaleLiveRunId,
} from "./useRunsPanelView";
import { useScopeContext } from "./useScopeContext";

/** Everything the Runs tab reads and does: the list, the open run, and the canvas it follows. */
export function useRunsPanelController(workflowId: string | undefined) {
  const { workspaceId } = useScopeContext();
  const history = useRunHistory(workspaceId, workflowId ?? null);

  const signals = useCanvasRunSignals(workflowId ?? null);
  const { shownRunId, isLiveCanvas } = signals;
  const { viewRunId, setViewRunId, showRunView, headingRef } = useRunViewTarget(
    workflowId ?? null,
    shownRunId,
    isLiveCanvas,
  );
  const staleLiveRunId = useStaleLiveRunId(viewRunId, shownRunId, isLiveCanvas);
  const record = useRunRecord(workspaceId, viewRunId);
  const { rootRef, rememberReturnFocus } = useRunsPanelFocus(
    viewRunId,
    history.runs,
  );

  const facts = deriveRunViewFacts(history.runs, viewRunId, record.run);
  const { iteration } = facts;
  // A data-driven run's iterations run one after another, so the view follows
  // each to the next. A load run's iterations run in parallel: there is no
  // "next" one, so none is followed.
  const followsIterations = iteration === null || iteration.load !== true;
  useFollowLiveRun(
    viewRunId,
    setViewRunId,
    signals,
    followsIterations,
    iteration !== null && iteration.index < iteration.count,
  );

  const actions = useRunsPanelActions({
    workflowId,
    viewRunId,
    history,
    showRunView,
    setViewRunId,
    rememberReturnFocus,
  });

  const notice = runViewNotice(
    viewRunId,
    shownRunId,
    isLiveCanvas,
    staleLiveRunId,
  );

  return {
    history,
    record,
    facts,
    notice,
    shownRunId,
    viewRunId,
    headingRef,
    rootRef,
    ...actions,
  };
}
