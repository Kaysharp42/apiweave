import { useLayoutEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FolderOpen, TrendingUp, Workflow } from "lucide-react";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import { Badge } from "../atoms/Badge";
import { IconButton } from "../atoms/IconButton";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { TruncatedText } from "../atoms/TruncatedText";
import { RunStrip } from "../molecules/RunStrip";
import { RunWorkflowPanel } from "./RunWorkflowPanel";
import { RUN_STATUS_TONE_TEXT } from "../../constants/runStatusTone";
import { RUN_STRIP_COMPACT_SLOTS } from "../../constants/runStrip";
import { formatRunDuration } from "../../utils/formatRunTime";
import { canvasTextMeasurer, runOverviewColumns } from "../../utils/runOverviewColumns";
import {
  describeRunMark,
  formatRunClock,
  groupStatus,
  latestRunMark,
  needsAttention,
  paceChange,
  passRate,
  projectStatusText,
  slowMarkIndexes,
  workflowStatusText,
} from "../../utils/runOverviewText";
import { PagedRows } from "../molecules/PagedRows";
import type { RunOverviewTableProps } from "../../types/RunOverviewTableProps";
import type { RunOverviewTableRow } from "../../types/RunOverviewTableRow";
import type { RunPaceChange } from "../../types/RunPaceChange";

/**
 * One grid for every row, so names, strips, times and statuses line up in
 * columns. Its tracks come from `runOverviewColumns`, sized to what the rows
 * hold and set once on the section. Under 56rem of table width the last-run,
 * usual and change columns give way, so the names keep their room: the Status
 * column then carries the change in place of a plain "Passed", and the strip
 * narrows to its newest runs.
 */
const GRID = "grid grid-cols-(--overview-cols) items-center gap-x-3 px-4 @4xl:grid-cols-(--overview-cols-wide)";
const WIDE_ONLY = "hidden @4xl:block";
const LOOSE_KEY = "__not-in-a-project__";

const TOGGLE =
  "flex min-w-0 items-center gap-2 rounded-(--aw-radius-sm) text-left focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

function Chevron({ open }: { readonly open: boolean }) {
  const Icon = open ? ChevronDown : ChevronRight;
  return <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-muted" />;
}

/** The time of a row's newest run, or a dash when it has none. */
function lastRunClock(at: string | null): string {
  return at === null ? "—" : formatRunClock(at);
}

/**
 * A workflow's status, with its pass rate from the wide breakpoint. Narrow, the
 * Change column is gone: a failure's reason stays, and the change replaces a plain "Passed".
 */
function WorkflowStatusCell({ workflow, change }: { readonly workflow: RunOverviewWorkflow; readonly change: RunPaceChange | null }) {
  const status = workflowStatusText(workflow);
  const narrowStatus = status.tone === "error" || change === null ? status.text : change.text;
  const narrowTone = narrowStatus === status.text ? status.tone : "warning";
  const rate = passRate(workflow.marks);
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      {narrowStatus === status.text ? (
        <TruncatedText className={`block ${RUN_STATUS_TONE_TEXT[status.tone]}`}>{status.text}</TruncatedText>
      ) : (
        <>
          <TruncatedText className={`block @4xl:hidden ${RUN_STATUS_TONE_TEXT[narrowTone]}`}>{narrowStatus}</TruncatedText>
          <TruncatedText className={`hidden @4xl:block ${RUN_STATUS_TONE_TEXT[status.tone]}`}>{status.text}</TruncatedText>
        </>
      )}
      {rate !== null && (
        <span className={`${WIDE_ONLY} ml-auto shrink-0`} title={`${rate.passed} of the last ${rate.total} runs passed`}>
          <Badge variant={rate.tone} size="sm">
            <span aria-hidden="true">{rate.percent}%</span>
            <span className="sr-only">{`${rate.percent}% pass rate: ${rate.passed} of the last ${rate.total} runs passed`}</span>
          </Badge>
        </span>
      )}
    </span>
  );
}

/** The wide-only Change column: why the workflow needs a look, or nothing. */
function WorkflowChangeCell({ change }: { readonly change: RunPaceChange | null }) {
  if (change === null) return <span className="hidden @4xl:block" />;
  return (
    <span className="hidden min-w-0 items-center gap-1.5 text-xs tabular-nums text-text-secondary @4xl:flex">
      {change.kind === "slower" && <TrendingUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-status-warning" />}
      <TruncatedText className={change.kind === "failing" ? "text-status-error" : change.kind === "slower" ? "text-status-warning" : ""}>{change.text}</TruncatedText>
    </span>
  );
}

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
export function RunOverviewTable({ overview, filter, query, sort, environmentName, onOpenRun, onOpenWorkflow, onOpenProject }: RunOverviewTableProps) {
  const [groupChoice, setGroupChoice] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [openWorkflows, setOpenWorkflows] = useState<ReadonlySet<string>>(new Set());
  // Measured in the page's font once it has loaded, so a late web font does not leave the columns sized to its fallback.
  const [fontsLoaded, setFontsLoaded] = useState(false);
  useLayoutEffect(() => {
    void document.fonts?.ready.then(() => setFontsLoaded(true));
  }, []);
  const columns = useMemo(
    () => runOverviewColumns(overview, canvasTextMeasurer(), getComputedStyle(document.body).fontFamily),
    [overview, fontsLoaded],
  );
  const slots = overview.runsPerWorkflow;
  const filterActive = filter !== "all" || query !== "";

  const describe = (mark: RunOverviewMark, isProject = false): string => describeRunMark(mark, environmentName, isProject);

  const toggleGroup = (group: RunOverviewGroup, open: boolean) =>
    setGroupChoice((choices) => new Map(choices).set(groupKey(group), !open));
  const toggleWorkflow = (workflowId: string) =>
    setOpenWorkflows((open) => {
      const next = new Set(open);
      if (!next.delete(workflowId)) next.add(workflowId);
      return next;
    });

  const workflowRow = (workflow: RunOverviewWorkflow, continuedProject?: string) => {
    const open = openWorkflows.has(workflow.workflowId);
    const latest = latestRunMark(workflow);
    const change = paceChange(workflow);
    return (
      <div key={workflow.workflowId}>
        <div className={`${GRID} h-11 border-t border-border/50 hover:bg-surface-hover ${open ? "bg-surface-hover/50" : ""}`}>
          <RunStatusGlyph status={latest?.status ?? "none"} />
          <button
            type="button"
            aria-expanded={open}
            onClick={() => toggleWorkflow(workflow.workflowId)}
            className={`${TOGGLE} pl-5`}
          >
            <Chevron open={open} />
            <span className="min-w-0">
              {continuedProject && <TruncatedText className="block text-2xs text-text-muted">{continuedProject}</TruncatedText>}
              <TruncatedText className="block text-body font-medium text-text-primary">{workflow.name}</TruncatedText>
            </span>
          </button>
          {columns.strip && <RunStrip
            marks={workflow.marks}
            slots={slots}
            label={workflow.name}
            note={change === null ? undefined : change.text.charAt(0).toLowerCase() + change.text.slice(1)}
            usualMs={workflow.pace.usualMs}
            slow={slowMarkIndexes(workflow)}
            describe={(mark) => describe(mark)}
            onOpen={(mark) => mark.runId !== null && onOpenRun(workflow.workflowId, mark.runId)}
          />}
          {columns.lastRun && <span className={`${WIDE_ONLY} text-xs tabular-nums text-text-secondary`}>{lastRunClock(workflow.lastRunAt)}</span>}
          {columns.usual && <span className={`${WIDE_ONLY} text-right text-xs tabular-nums text-text-secondary`}>{formatRunDuration(workflow.pace.usualMs)}</span>}
          <WorkflowStatusCell workflow={workflow} change={change} />
          {columns.change && <WorkflowChangeCell change={change} />}
          <IconButton size="xs" className="justify-self-end" tooltip="Open on canvas" aria-label={`Open ${workflow.name} on canvas`} onClick={() => onOpenWorkflow(workflow.workflowId)}>
            <Workflow className="h-3.5 w-3.5" />
          </IconButton>
        </div>
        {open && (
          // The rule hangs from the chevron, so each run's time starts under the workflow's name.
          <div className="ml-18.75 mr-4 border-l border-border pl-0.5">
            <RunWorkflowPanel
              workspaceId={overview.workspaceId}
              workflow={workflow}
              environmentId={overview.environmentId}
              slots={slots}
              environmentName={environmentName}
              onOpenRun={(runId) => onOpenRun(workflow.workflowId, runId)}
            />
          </div>
        )}
      </div>
    );
  };

  const groupRow = (group: RunOverviewGroup, open: boolean) => {
    const status = projectStatusText(group);
    const name = group.name ?? "Not in a project";
    return (
      <div key={groupKey(group)} className={`${GRID} h-11 border-t border-border hover:bg-surface-hover`}>
        <RunStatusGlyph status={groupStatus(group)} />
        <button type="button" aria-expanded={open} onClick={() => toggleGroup(group, open)} className={TOGGLE}>
          <Chevron open={open} />
          {/* The count wraps out of sight, whole, when the name needs the room: the name is what the row is for. */}
          <span className="flex h-5 min-w-0 flex-1 flex-wrap gap-x-2 gap-y-4 overflow-hidden">
            <TruncatedText className="max-w-full text-body font-semibold">{name}</TruncatedText>
            <span className="whitespace-nowrap text-xs text-text-muted">
              {group.workflows.length} workflow{group.workflows.length === 1 ? "" : "s"}
            </span>
          </span>
        </button>
        {columns.strip &&
          (group.projectId === null ? (
            <span />
          ) : (
            <RunStrip marks={group.marks} slots={slots} label={name} usualMs={null} describe={(mark) => describe(mark, true)} />
          ))}
        {columns.lastRun && <span className={`${WIDE_ONLY} text-xs tabular-nums text-text-secondary`}>{lastRunClock(group.lastRunAt)}</span>}
        {/* A project has no usual time of its own: its project runs' bars carry the pace. */}
        {columns.usual && <span className={WIDE_ONLY} />}
        <span className="min-w-0 text-xs">
          <TruncatedText className={`block ${RUN_STATUS_TONE_TEXT[status.tone]}`}>{status.text}</TruncatedText>
        </span>
        {columns.change && <span className={WIDE_ONLY} />}
        {group.projectId !== null ? (
          <IconButton size="xs" className="justify-self-end" tooltip="Open project" aria-label={`Open ${name}`} onClick={() => group.projectId !== null && onOpenProject(group.projectId)}>
            <FolderOpen className="h-3.5 w-3.5" />
          </IconButton>
        ) : (
          <span />
        )}
      </div>
    );
  };

  const rows: RunOverviewTableRow[] = [];
  for (const group of overview.groups) {
    const key = groupKey(group);
    const open = filterActive || (groupChoice.get(key) ?? needsAttention(group));
    rows.push({ kind: "group", group, open });
    if (!open) continue;
    if (group.workflows.length === 0) rows.push({ kind: "empty", group });
    for (const workflow of group.workflows) rows.push({ kind: "workflow", workflow, group });
  }

  return (
    <section
      aria-label="Recent runs by project and workflow"
      className="@container text-text-primary"
      style={{ "--overview-cols": columns.narrow, "--overview-cols-wide": columns.wide } as React.CSSProperties}
    >
      {/* Column captions for the eye; each control names itself for a screen reader. */}
      <div aria-hidden="true" className={`${GRID} h-9 text-xs text-text-muted`}>
        <span />
        <span>Project and workflow</span>
        {columns.strip && <span className="truncate @4xl:hidden">Last {Math.min(slots, RUN_STRIP_COMPACT_SLOTS)} runs</span>}
        {columns.strip && <span className="hidden truncate @4xl:block">Last {slots} runs, newest on the right</span>}
        {columns.lastRun && <span className={WIDE_ONLY}>Last run</span>}
        {columns.usual && <span className={`${WIDE_ONLY} text-right`}>Usual</span>}
        <span>Status</span>
        {columns.change && <span className={WIDE_ONLY}>Change</span>}
        <span />
      </div>
      <PagedRows key={`${filter}:${sort}:${query}`} rows={rows} rowHeight={2.75}>
        {(row, index) => {
          if (row.kind === "group") return groupRow(row.group, row.open);
          const project = index === 0 ? row.group.name ?? "Not in a project" : undefined;
          if (row.kind === "workflow") return workflowRow(row.workflow, project);
          return <p key={`${groupKey(row.group)}:empty`} className="border-t border-border/50 px-4 py-2 pl-14 text-xs text-text-muted">No workflows in {project ?? "this project"}.</p>;
        }}
      </PagedRows>
    </section>
  );
}
