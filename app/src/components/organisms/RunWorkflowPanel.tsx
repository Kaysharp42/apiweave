import { useMemo, useState } from "react";
import { GitCompare, RotateCcw, Workflow } from "lucide-react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunWorkflowStep } from "@shared/types/RunWorkflowStep";
import { Button } from "../atoms/Button";
import { Kbd } from "../atoms/Kbd";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { Spinner } from "../atoms/Spinner";
import { TruncatedText } from "../atoms/TruncatedText";
import { RunChart } from "../molecules/RunChart";
import { RunMarkList } from "../molecules/RunMarkList";
import { AgentLaunchButton } from "./AgentLaunchButton";
import { LastPassCompareDialog } from "./LastPassCompareDialog";
import { RunWaitingLine } from "../molecules/RunWaitingLine";
import { RunTimeline } from "./RunTimeline";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { useOpenAgentSession } from "../../hooks/useAgentDockControls";
import { useRerunFailedRun } from "../../hooks/useRerunFailedRun";
import { useRunRecord } from "../../hooks/useRunRecord";
import { useRunWorkflowDetail } from "../../hooks/useRunWorkflowDetail";
import { describeRunMark, formatRunClock, startedByLabel } from "../../utils/runOverviewText";
import { handoffPrompt } from "../../utils/runWorkflowDetailText";
import type { RunWorkflowPanelProps } from "../../types/RunWorkflowPanelProps";

/** A key in the hint row, drawn as a keycap like Home's other shortcut hints, in the sans face, where "O" does not read as zero. */
const KEYCAP = "inline-flex min-w-5 font-sans items-center justify-center rounded-(--aw-radius-sm) border border-border bg-surface-overlay px-1 text-text-secondary";

/** The newest mark with a run behind it: what the panel shows until the user picks another. */
function newestRun(marks: readonly RunOverviewMark[]): RunOverviewMark | null {
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index]!;
    if (mark.runId !== null && mark.status !== "skipped") return mark;
  }
  return null;
}

/**
 * A workflow opened on Home: its last runs as a chart with the edits between
 * them, the runs newest first with each one's steps as a track, and the chosen
 * run's waterfall and evidence underneath — all without leaving Home. The
 * overview's marks show at once; step timings, edit markers and step names
 * follow from the on-demand detail.
 */
export function RunWorkflowPanel({ workspaceId, workflow, environmentId, slots, environmentName, onOpenRun }: RunWorkflowPanelProps) {
  const { detail, isLoading, error, reload } = useRunWorkflowDetail(workspaceId, workflow.workflowId, environmentId, workflow.marks);
  const marks = detail?.marks ?? workflow.marks;
  const [chosenRunId, setChosenRunId] = useState<string | null>(null);
  // A chosen run that scrolled out of the window falls back to the newest.
  const chosen = marks.find((mark) => mark.runId !== null && mark.runId === chosenRunId) ?? newestRun(marks);
  const selectedRunId = chosen?.runId ?? null;
  const record = useRunRecord(selectedRunId === null ? null : workspaceId, selectedRunId);
  const rerunFailed = useRerunFailedRun(workspaceId);
  const openAgentSession = useOpenAgentSession();
  const [rerunning, setRerunning] = useState(false);
  const [comparing, setComparing] = useState(false);

  const stepsByRun = useMemo(
    () => new Map<string, readonly RunWorkflowStep[]>((detail?.runs ?? []).map((run) => [run.runId, run.steps])),
    [detail],
  );
  // One scale for every row's track: the longest run's steps fill it.
  const stepScaleMs = useMemo(
    () => Math.max(0, ...(detail?.runs ?? []).map((run) => run.steps.reduce((sum, step) => sum + step.durationMs, 0))),
    [detail],
  );
  const usualMs = useMemo(
    () => Object.fromEntries((stepsByRun.get(selectedRunId ?? "") ?? []).flatMap((step) => (step.usualMs === null ? [] : [[step.nodeId, step.usualMs] as const]))),
    [stepsByRun, selectedRunId],
  );
  const nodeLabels = detail?.nodeLabels;
  const stepLabel = (nodeId: string) => nodeLabels?.[nodeId] ?? nodeId;
  const describe = (mark: RunOverviewMark) => describeRunMark(mark, environmentName);
  const choose = (mark: RunOverviewMark) => setChosenRunId(mark.runId);
  const open = (mark: RunOverviewMark) => mark.runId !== null && onOpenRun(mark.runId);
  const rerun = (mark: RunOverviewMark) => {
    if (mark.runId === null || rerunning) return;
    setRerunning(true);
    void rerunFailed(workflow.workflowId, mark.runId, mark.environmentId).finally(() => setRerunning(false));
  };

  if (marks.length === 0) {
    return <p className="px-3 py-2 text-xs text-text-muted">This workflow has not run{environmentId === null ? "" : " in this environment"} yet.</p>;
  }

  return (
    <div className="space-y-3 py-3 pl-3">
      <RunChart
        marks={marks}
        slots={slots}
        label={workflow.name}
        usualMs={workflow.pace.usualMs}
        editMarkers={detail?.editMarkers ?? []}
        selectedRunId={selectedRunId}
        describe={describe}
        onSelect={choose}
        onOpen={open}
      />

      {error !== null && (
        <p className="flex items-center gap-2 text-xs text-text-secondary">
          Step timings could not be loaded: {error}
          <Button variant="ghost" size="xs" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={reload}>
            Try again
          </Button>
        </p>
      )}

      <div className="-ml-3">
        <RunMarkList
          marks={marks}
          environmentName={environmentName}
          selectedRunId={selectedRunId}
          onSelect={choose}
          onOpen={open}
          onRerun={rerun}
          stepsOf={(runId) => stepsByRun.get(runId)}
          stepScaleMs={stepScaleMs}
          stepLabel={stepLabel}
        />
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 text-2xs text-text-muted">
          <span className="inline-flex items-center gap-1">
            <Kbd className={KEYCAP}>↑</Kbd>
            <Kbd className={KEYCAP}>↓</Kbd> choose a run
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd className={KEYCAP}>←</Kbd>
            <Kbd className={KEYCAP}>→</Kbd> move on the chart
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd className={KEYCAP}>O</Kbd>
            <span>/</span>
            <Kbd className={KEYCAP}>Enter</Kbd> open on canvas
          </span>
          {chosen?.status === "failed" && (
            <span className="inline-flex items-center gap-1">
              <Kbd className={KEYCAP}>R</Kbd> rerun failed steps
            </span>
          )}
          {isLoading && detail === null && (
            <span className="flex items-center gap-1.5">
              <Spinner size="xs" /> Loading step timings
            </span>
          )}
        </p>
      </div>

      {chosen !== null && selectedRunId !== null && (
        <section aria-label={`Run at ${formatRunClock(chosen.at)}`} className="rounded-(--aw-radius-md) border border-border">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2">
            <RunStatusGlyph status={chosen.status} />
            <span className="text-body font-medium text-text-primary">
              {RUN_STATUS_BADGE[chosen.status].label} at {formatRunClock(chosen.at)}
            </span>
            <span className="flex min-w-0 flex-1">
              <TruncatedText className="text-xs text-text-secondary">
                {[startedByLabel(chosen.startedBy, chosen.trigger), environmentName(chosen.environmentId)].filter((part) => part !== null).join(" · ")}
              </TruncatedText>
            </span>
            {/* The actions wrap as one group, so a narrow window never strands Open on canvas on a line of its own. */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
              {chosen.status === "failed" && (
                <>
                  <Button variant="ghost" size="xs" icon={<RotateCcw className="h-3.5 w-3.5" />} loading={rerunning} onClick={() => rerun(chosen)}>
                    Rerun failed steps
                  </Button>
                  <Button variant="ghost" size="xs" icon={<GitCompare className="h-3.5 w-3.5" />} onClick={() => setComparing(true)}>
                    Compare with last pass
                  </Button>
                  <AgentLaunchButton
                    // A new run is a new task: the prompt field starts over.
                    key={selectedRunId}
                    scopeKind="workflow"
                    scopeId={workflow.workflowId}
                    compact
                    verb="Hand to"
                    defaultPrompt={handoffPrompt(workflow.name, selectedRunId, chosen.at, environmentName(chosen.environmentId), chosen.failureMessage)}
                    onEmbeddedSession={openAgentSession}
                  />
                </>
              )}
              <Button variant="secondary" size="xs" icon={<Workflow className="h-3.5 w-3.5" />} onClick={() => onOpenRun(selectedRunId)}>
                Open on canvas
              </Button>
            </div>
          </header>
          {chosen.status === "failed" && chosen.failureMessage !== null && (
            // The whole reason, wrapped: a row of the list clips it to one line. Scrolls past a few lines; a tab stop, so a keyboard can scroll it.
            <div
              role="region"
              tabIndex={0}
              aria-label="Why it failed"
              className="max-h-24 overflow-y-auto border-b border-border px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap text-status-error focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--aw-primary)"
            >
              {chosen.failureMessage}
            </div>
          )}
          <RunWaitingLine waitingFor={record.run?.waitingFor ?? null} announce className="[&>*]:m-3" />
          <RunTimeline
            run={record.run}
            loading={record.loading || (record.run === null && record.error === null)}
            error={record.error}
            onRetry={record.retry}
            nodeLabels={nodeLabels ?? {}}
            usualMs={usualMs}
            className="p-3"
          />
        </section>
      )}

      {comparing && selectedRunId !== null && (
        <LastPassCompareDialog
          workspaceId={workspaceId}
          workflowId={workflow.workflowId}
          workflowName={workflow.name}
          marks={marks}
          runId={selectedRunId}
          onClose={() => setComparing(false)}
        />
      )}
    </div>
  );
}
