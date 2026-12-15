import { useState } from "react";
import { ChevronDown, ChevronRight, FolderOpen, TrendingUp, Workflow } from "lucide-react";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import { IconButton } from "../atoms/IconButton";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { RunMarkList } from "../molecules/RunMarkList";
import { RunStrip } from "../molecules/RunStrip";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { RUN_STRIP_COMPACT_SLOTS } from "../../constants/runStrip";
import { formatRunDuration } from "../../utils/formatRunTime";
import {
  formatRunClock,
  groupStatus,
  latestRunMark,
  needsAttention,
  paceChange,
  projectStatusText,
  slowMarkIndexes,
  startedByLabel,
  workflowStatusText,
} from "../../utils/runOverviewText";
import type { RunOverviewTableProps } from "../../types/RunOverviewTableProps";

/**
 * One grid for every row, so names, strips, times and statuses line up in
 * columns. Under 56rem of table width the last-run, usual and change columns
 * give way, so the names keep their room: the Status column then carries the
 * change in place of a plain "Passed", and the strip narrows to its newest
 * runs. From 56rem the strip column is wide enough (15rem) to hold every slot.
 */
const GRID =
  "grid grid-cols-[1rem_minmax(0,1fr)_8rem_minmax(0,11rem)_1.5rem] items-center gap-x-4 px-4 @4xl:grid-cols-[1rem_minmax(0,16rem)_minmax(15rem,1fr)_5rem_3.5rem_minmax(0,9rem)_minmax(0,12rem)_1.5rem]";
const WIDE_ONLY = "hidden @4xl:block";
const LOOSE_KEY = "__not-in-a-project__";

const TOGGLE =
  "flex min-w-0 items-center gap-2 rounded-(--aw-radius-sm) text-left focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

function groupKey(group: RunOverviewGroup): string {
  return group.projectId ?? LOOSE_KEY;
}

/**
 * The Home page's table: each project with its workflows, latest run first,
 * and every row's recent runs as a strip.
 *
 * A project opens on its own when something in it failed or got slower and
 * stays closed when it is all passing, until the user opens or closes it, and
 * every shown group stays open while a focus filter is active. A workflow opens
 * into its recent runs; a run (a mark, or a row of that list) opens on the canvas.
 */
export function RunOverviewTable({ overview, filter, environmentName, onOpenRun, onOpenWorkflow, onOpenProject }: RunOverviewTableProps) {
  const [groupChoice, setGroupChoice] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [openWorkflows, setOpenWorkflows] = useState<ReadonlySet<string>>(new Set());
  const slots = overview.runsPerWorkflow;
  const filterActive = filter !== "all";

  const describe = (mark: RunOverviewMark, isProject = false): string => {
    const parts = [
      isProject ? `Project run ${RUN_STATUS_BADGE[mark.status].label.toLowerCase()}` : mark.status === "skipped" ? "Not reached" : RUN_STATUS_BADGE[mark.status].label,
      formatRunClock(mark.at),
      mark.status === "skipped" ? null : formatRunDuration(mark.durationMs),
      startedByLabel(mark.startedBy),
      environmentName(mark.environmentId),
    ].filter((part): part is string => part !== null && part !== "—");
    const reason = mark.status === "failed" && mark.failureMessage !== null ? ` — ${mark.failureMessage}` : "";
    return `${parts.join(" · ")}${reason}`;
  };

  const toggleGroup = (group: RunOverviewGroup, open: boolean) =>
    setGroupChoice((choices) => new Map(choices).set(groupKey(group), !open));
  const toggleWorkflow = (workflowId: string) =>
    setOpenWorkflows((open) => {
      const next = new Set(open);
      if (!next.delete(workflowId)) next.add(workflowId);
      return next;
    });

  const workflowRow = (workflow: RunOverviewWorkflow) => {
    const open = openWorkflows.has(workflow.workflowId);
    const latest = latestRunMark(workflow);
    const status = workflowStatusText(workflow);
    const change = paceChange(workflow);
    // Narrow, the Change column is gone: a failure's reason stays, and the change replaces a plain "Passed".
    const narrowStatus = status.failed || change === null ? status.text : change.text;
    return (
      <div key={workflow.workflowId} className="border-t border-border/50">
        <div className={`${GRID} h-11 hover:bg-surface-hover ${open ? "bg-surface-hover/50" : ""}`}>
          <RunStatusGlyph status={latest?.status ?? "none"} />
          <button
            type="button"
            aria-expanded={open}
            onClick={() => toggleWorkflow(workflow.workflowId)}
            className={`${TOGGLE} pl-5`}
          >
            {open ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-muted" /> : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-muted" />}
            <span className="truncate text-body font-medium text-text-primary">{workflow.name}</span>
          </button>
          <RunStrip
            marks={workflow.marks}
            slots={slots}
            label={workflow.name}
            note={change === null ? undefined : change.text.charAt(0).toLowerCase() + change.text.slice(1)}
            usualMs={workflow.pace.usualMs}
            slow={slowMarkIndexes(workflow)}
            describe={(mark) => describe(mark)}
            onOpen={(mark) => mark.runId !== null && onOpenRun(workflow.workflowId, mark.runId)}
          />
          <span className={`${WIDE_ONLY} text-xs tabular-nums text-text-secondary`}>{workflow.lastRunAt === null ? "—" : formatRunClock(workflow.lastRunAt)}</span>
          <span className={`${WIDE_ONLY} text-right text-xs tabular-nums text-text-secondary`}>{formatRunDuration(workflow.pace.usualMs)}</span>
          <span className={`truncate text-xs ${status.failed ? "text-status-error" : "text-text-secondary"}`}>
            {narrowStatus === status.text ? (
              <span title={status.text}>{status.text}</span>
            ) : (
              <>
                <span title={narrowStatus} className="@4xl:hidden">{narrowStatus}</span>
                <span title={status.text} className="hidden @4xl:inline">{status.text}</span>
              </>
            )}
          </span>
          {change === null ? (
            <span className="hidden @4xl:block" />
          ) : (
            <span className="hidden min-w-0 items-center gap-1.5 text-xs tabular-nums text-text-secondary @4xl:flex" title={change.text}>
              {change.kind === "slower" && <TrendingUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-status-warning" />}
              <span className={`truncate ${change.kind === "failing" ? "text-status-error" : ""}`}>{change.text}</span>
            </span>
          )}
          <IconButton size="xs" tooltip="Open on canvas" aria-label={`Open ${workflow.name} on canvas`} onClick={() => onOpenWorkflow(workflow.workflowId)}>
            <Workflow className="h-3.5 w-3.5" />
          </IconButton>
        </div>
        {open && (
          // The rule hangs from the chevron, so each run's time starts under the workflow's name.
          <div className="ml-[4.6875rem] mr-4 border-l border-border pl-0.5">
            {workflow.marks.length === 0 ? (
              <p className="px-3 py-2 text-xs text-text-muted">This workflow has not run{overview.environmentId === null ? "" : " in this environment"} yet.</p>
            ) : (
              <RunMarkList
                marks={workflow.marks}
                environmentName={environmentName}
                onOpen={(mark) => mark.runId !== null && onOpenRun(workflow.workflowId, mark.runId)}
              />
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section aria-label="Recent runs by project and workflow" className="@container text-text-primary">
      {/* Column captions for the eye; each control names itself for a screen reader. */}
      <div aria-hidden="true" className={`${GRID} h-9 text-xs text-text-muted`}>
        <span />
        <span>Project and workflow</span>
        <span className="truncate @4xl:hidden">Last {Math.min(slots, RUN_STRIP_COMPACT_SLOTS)} runs</span>
        <span className="hidden truncate @4xl:block">Last {slots} runs, newest on the right</span>
        <span className={WIDE_ONLY}>Last run</span>
        <span className={`${WIDE_ONLY} text-right`}>Usual</span>
        <span>Status</span>
        <span className={WIDE_ONLY}>Change</span>
        <span />
      </div>
      {overview.groups.map((group) => {
        const open = filterActive || (groupChoice.get(groupKey(group)) ?? needsAttention(group));
        const status = projectStatusText(group);
        const name = group.name ?? "Not in a project";
        return (
          <div key={groupKey(group)} className="border-t border-border">
            <div className={`${GRID} h-13 hover:bg-surface-hover`}>
              <RunStatusGlyph status={groupStatus(group)} />
              <button type="button" aria-expanded={open} onClick={() => toggleGroup(group, open)} className={TOGGLE}>
                {open ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-muted" /> : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-muted" />}
                <span className="truncate text-body font-semibold">{name}</span>
                <span className="shrink-0 text-xs text-text-muted">
                  {group.workflows.length} workflow{group.workflows.length === 1 ? "" : "s"}
                </span>
              </button>
              {group.projectId === null ? (
                <span />
              ) : (
                <RunStrip marks={group.marks} slots={slots} label={name} usualMs={null} describe={(mark) => describe(mark, true)} />
              )}
              <span className={`${WIDE_ONLY} text-xs tabular-nums text-text-secondary`}>{group.lastRunAt === null ? "—" : formatRunClock(group.lastRunAt)}</span>
              {/* A project has no usual time of its own: its project runs' bars carry the pace. */}
              <span className={WIDE_ONLY} />
              <span className={`truncate text-xs ${status.failed ? "text-status-error" : "text-text-secondary"}`} title={status.text}>
                {status.text}
              </span>
              <span className={WIDE_ONLY} />
              {group.projectId !== null ? (
                <IconButton size="xs" tooltip="Open project" aria-label={`Open ${name}`} onClick={() => group.projectId !== null && onOpenProject(group.projectId)}>
                  <FolderOpen className="h-3.5 w-3.5" />
                </IconButton>
              ) : (
                <span />
              )}
            </div>
            {open &&
              (group.workflows.length === 0 ? (
                <p className="border-t border-border/50 px-4 py-2 pl-14 text-xs text-text-muted">No workflows in this project.</p>
              ) : (
                group.workflows.map(workflowRow)
              ))}
          </div>
        );
      })}
    </section>
  );
}
