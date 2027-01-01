import { useEffect, useState } from "react";
import { Activity, Lock } from "lucide-react";
import {
  buildTimeline,
  formatTimelineDuration,
} from "../../utils/runTimeline";
import { nodeResultBadge } from "../../constants/runStatus";
import { formatRunDuration } from "../../utils/formatRunTime";
import { EmptyState } from "../molecules/EmptyState";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { TruncatedText } from "../atoms/TruncatedText";
import { Card } from "../molecules/Card";
import { FigureStrip } from "../molecules/FigureStrip";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { SecretResolutionIndicator } from "../molecules/SecretResolutionIndicator";
import { StatusBadge } from "../molecules/StatusBadge";
import type { Run } from "@shared/types/Run";
import type {
  FigureItem,
  KeyValueItem,
  RunTimelineViewProps,
  TimelineData,
  TimelineRow,
} from "../../types";

/** The bar's fill for a node status; running is amber, unknown is muted. */
function rowColor(status: string): string {
  switch (status) {
    case "passed":
      return "bg-status-success/70";
    case "failed":
      return "bg-status-error/70";
    case "running":
      return "bg-status-running/70";
    default:
      return "bg-text-muted/40";
  }
}

/**
 * Split a formatted duration so the figure keeps its unit at the smaller size.
 * A run with no duration yet has none to split; the dash comes from the same
 * helper as the run header's figure.
 */
function durationFigure(
  ms: number | null | undefined,
): { value: string; unit: string } {
  if (typeof ms !== "number") {
    return { value: formatRunDuration(ms), unit: "" };
  }
  const text = formatTimelineDuration(ms);
  const unit = text.endsWith("ms") ? "ms" : "s";
  return { value: text.slice(0, text.length - unit.length), unit };
}

type ResolvedSecrets = NonNullable<Run["resolvedSecrets"]>;

/** The strip above the waterfall; a run still in flight has no duration yet, and "0ms" would read as done. */
function timelineFigures(
  timeline: TimelineData,
  duration: Run["duration"],
  secretCount: number,
): FigureItem[] {
  const failedCount = timeline.rows.filter(
    (row) => row.status === "failed",
  ).length;
  return [
    { label: "Duration", ...durationFigure(duration) },
    { label: "Nodes", value: String(timeline.rows.length) },
    {
      label: "Failed",
      value: String(failedCount),
      ...(failedCount > 0 ? { tone: "error" as const } : {}),
    },
    { label: "Secrets", value: String(secretCount) },
  ];
}

/** The selected node's own figures; absent timestamps and status code are left out. */
function selectedNodeItems(selected: TimelineRow): KeyValueItem[] {
  return [
    {
      label: "Duration",
      value: formatTimelineDuration(selected.duration),
      mono: true,
    },
    ...(selected.startedAt
      ? [
          {
            label: "Started",
            value: new Date(selected.startedAt).toLocaleTimeString(),
            mono: true,
          },
        ]
      : []),
    ...(selected.completedAt
      ? [
          {
            label: "Finished",
            value: new Date(selected.completedAt).toLocaleTimeString(),
            mono: true,
          },
        ]
      : []),
    ...(selected.statusCode !== undefined
      ? [
          {
            label: "Status code",
            value: (
              <Badge variant="info" size="sm">
                {selected.statusCode}
              </Badge>
            ),
          },
        ]
      : []),
  ];
}

function TimelineLoading() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16">
      <Spinner size="lg" />
      <span className="text-body text-text-secondary">Loading run…</span>
    </div>
  );
}

function TimelineError({
  error,
  onRetry,
}: {
  readonly error: string;
  readonly onRetry: (() => void) | undefined;
}) {
  return (
    <Notice
      tone="error"
      title="Could not load this run."
      action={
        onRetry !== undefined ? (
          <Button variant="secondary" size="xs" onClick={onRetry}>
            Retry
          </Button>
        ) : undefined
      }
    >
      <p className="text-xs text-text-secondary">{error}</p>
    </Notice>
  );
}

function TimelineEmpty({ run }: { readonly run: Run | null }) {
  if (run !== null && run.error !== undefined && run.error !== null && run.error !== "") {
    return (
      <Notice tone="error">
        <p className="wrap-anywhere">{run.error}</p>
      </Notice>
    );
  }
  if (run !== null && (run.status === "running" || run.status === "pending")) {
    // A run that waits for an answer says so above, and waits for no node.
    if (run.waitingFor !== undefined) return null;
    // A live run has no results to show until its first node settles.
    // Neutral copy, no spinner: the run is real, just not reportable yet.
    return (
      <p className="py-8 text-center text-body text-text-secondary">
        Waiting for the first node to finish…
      </p>
    );
  }
  return (
    <EmptyState
      icon={
        <Activity
          className="h-12 w-12 text-text-muted"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      }
      title="No execution data"
      description="This run recorded no node results."
    />
  );
}

function SecretsUsedCard({ secrets }: { readonly secrets: ResolvedSecrets }) {
  return (
    <Card
      title="Secrets used"
      description="Values are never shown."
      headingLevel={3}
    >
      <div className="flex flex-wrap gap-1.5">
        {secrets.map((secret) => (
          <Badge
            key={secret.name}
            variant={secret.resolved ? "success" : "error"}
            size="sm"
            title={
              secret.resolved
                ? `Resolved from ${secret.scopeType ?? "unknown"} scope`
                : "Not found in any scope"
            }
          >
            <Lock className="h-3 w-3" aria-hidden="true" />
            {secret.name}
            {/* Weight, not opacity: a faded scope fails contrast on the wash. */}
            <span className="font-normal">
              {secret.resolved ? ` · ${secret.scopeType}` : " · missing"}
            </span>
          </Badge>
        ))}
      </div>
    </Card>
  );
}

function WaterfallRow({
  row,
  totalMs,
  label,
  usualMs,
  selected,
  onClick,
}: {
  readonly row: TimelineRow;
  readonly totalMs: number;
  readonly label: string | undefined;
  readonly usualMs: number | undefined;
  readonly selected: boolean;
  readonly onClick: () => void;
}) {
  const leftPct = row.offsetMs !== null ? (row.offsetMs / totalMs) * 100 : 0;
  const widthPct = Math.max(2, (row.widthMs / totalMs) * 100);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={[
        "flex w-full flex-col gap-1 px-4 py-1.5 text-left transition-colors",
        "@[480px]:flex-row @[480px]:items-center @[480px]:gap-3",
        "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2",
        selected ? "bg-surface-hover" : "hover:bg-surface-hover",
      ].join(" ")}
    >
      {/* Narrow: name, duration and status on one line above the
          track. Wide: this wrapper dissolves and the four items
          line up as the modal's row did. */}
      <span className="flex w-full min-w-0 items-center gap-3 @[480px]:contents">
        <span className="flex min-w-0 flex-1 @[480px]:w-36 @[480px]:flex-none">
          <TruncatedText
            content={label === undefined ? row.nodeId : `${label} (${row.nodeId})`}
            className={[
              "text-body",
              label === undefined
                ? "font-mono text-text-secondary"
                : "font-medium text-text-primary",
            ].join(" ")}
          >
            {label ?? row.nodeId}
          </TruncatedText>
        </span>
        <span className="flex shrink-0 items-baseline gap-1.5 font-mono text-2xs tabular-nums @[480px]:order-last @[480px]:w-20 @[480px]:flex-col @[480px]:items-end @[480px]:gap-0">
          <span className="text-text-secondary">{formatTimelineDuration(row.duration)}</span>
          {usualMs !== undefined && row.status === "passed" && (
            <span className="font-sans text-text-muted">usually {formatTimelineDuration(usualMs)}</span>
          )}
        </span>
        {/* A fixed column at wide widths, so every row's track has
            the same width and bars line up on one time axis. */}
        <span className="flex shrink-0 justify-end overflow-hidden @[480px]:order-last @[480px]:w-24">
          <StatusBadge {...nodeResultBadge(row.status)} size="xs" />
        </span>
      </span>
      <div className="relative h-2 w-full rounded-(--aw-radius-sm) bg-well shadow-inset @[480px]:order-3 @[480px]:h-3 @[480px]:min-w-0 @[480px]:flex-1">
        <div
          className={`absolute inset-y-0 rounded-(--aw-radius-sm) ${rowColor(row.status)}`}
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
        />
      </div>
    </button>
  );
}

function WaterfallCard({
  timeline,
  selectedNodeId,
  labelFor,
  usualMs,
  onRowClick,
}: {
  readonly timeline: TimelineData;
  readonly selectedNodeId: string | null;
  readonly labelFor: (nodeId: string) => string | undefined;
  readonly usualMs: RunTimelineViewProps["usualMs"];
  readonly onRowClick: (nodeId: string) => void;
}) {
  return (
    <Card title="Waterfall" flush headingLevel={3} className="@container">
      {/* The axis uses the rows' columns, so its ends sit on the track's. */}
      <div
        aria-hidden="true"
        className="flex items-center gap-3 px-4 pt-2 pb-1 font-mono text-2xs text-text-secondary tabular-nums"
      >
        <span className="hidden w-36 shrink-0 @[480px]:block" />
        <span className="flex min-w-0 flex-1 justify-between">
          <span>0ms</span>
          <span>{formatTimelineDuration(timeline.totalMs)}</span>
        </span>
        <span className="hidden w-20 shrink-0 @[480px]:block" />
        <span className="hidden w-24 shrink-0 @[480px]:block" />
      </div>
      {timeline.rows.map((row: TimelineRow) => (
        <WaterfallRow
          key={row.nodeId}
          row={row}
          totalMs={timeline.totalMs}
          label={labelFor(row.nodeId)}
          usualMs={usualMs?.[row.nodeId]}
          selected={row.nodeId === selectedNodeId}
          onClick={() => onRowClick(row.nodeId)}
        />
      ))}
    </Card>
  );
}

function SelectedNodeCard({
  selected,
  label,
  resolvedSecrets,
}: {
  readonly selected: TimelineRow;
  readonly label: string | undefined;
  readonly resolvedSecrets: ResolvedSecrets;
}) {
  return (
    <Card
      title={label ?? selected.nodeId}
      description={
        label !== undefined ? (
          <span className="font-mono">{selected.nodeId}</span>
        ) : undefined
      }
      flush
      headingLevel={3}
    >
      <KeyValueList items={selectedNodeItems(selected)} />
      {selected.error && (
        <div className="px-4 pt-3">
          <Notice tone="error">
            <span className="block break-all font-mono text-xs">
              {selected.error}
            </span>
          </Notice>
        </div>
      )}
      {selected.secretRefs.length > 0 && (
        <div className="space-y-1.5 px-4 pt-3 pb-1">
          <div className="text-2xs font-semibold text-text-secondary">
            Secrets referenced
          </div>
          <SecretResolutionIndicator
            secretRefs={selected.secretRefs}
            resolvedSecrets={resolvedSecrets}
          />
        </div>
      )}
    </Card>
  );
}

/** The selected row, cleared with the run; `onRowSelect` hears a selection, never a clear. */
function useRowSelection(
  runId: string | null,
  onRowSelect: ((nodeId: string) => void) | undefined,
) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // A new run starts with nothing selected; a row from the old one is not it.
  useEffect(() => {
    setSelectedNodeId(null);
  }, [runId]);

  const handleRowClick = (nodeId: string) => {
    const next = selectedNodeId === nodeId ? null : nodeId;
    setSelectedNodeId(next);
    if (next !== null) onRowSelect?.(nodeId);
  };

  return { selectedNodeId, handleRowClick };
}

/** The figures, secrets, waterfall and selected node of a run with results. */
function TimelineReport({
  run,
  timeline,
  nodeLabels,
  usualMs,
  selectedNodeId,
  onRowClick,
}: {
  readonly run: Run | null;
  readonly timeline: TimelineData;
  readonly nodeLabels: RunTimelineViewProps["nodeLabels"];
  readonly usualMs: RunTimelineViewProps["usualMs"];
  readonly selectedNodeId: string | null;
  readonly onRowClick: (nodeId: string) => void;
}) {
  const resolvedSecrets = run?.resolvedSecrets ?? [];
  const selected = timeline.rows.find((r) => r.nodeId === selectedNodeId) ?? null;
  const labelFor = (nodeId: string): string | undefined => nodeLabels?.[nodeId];

  return (
    <>
      <FigureStrip
        items={timelineFigures(timeline, run?.duration, resolvedSecrets.length)}
      />
      {resolvedSecrets.length > 0 && <SecretsUsedCard secrets={resolvedSecrets} />}
      <WaterfallCard
        timeline={timeline}
        selectedNodeId={selectedNodeId}
        labelFor={labelFor}
        usualMs={usualMs}
        onRowClick={onRowClick}
      />
      {selected && (
        <SelectedNodeCard
          selected={selected}
          label={labelFor(selected.nodeId)}
          resolvedSecrets={resolvedSecrets}
        />
      )}
    </>
  );
}

/** What fills the timeline's root: the loading, error and empty states, or the report. */
function TimelineBody({
  run,
  timeline,
  loading,
  error,
  onRetry,
  nodeLabels,
  usualMs,
  onRowSelect,
}: RunTimelineViewProps & { readonly timeline: TimelineData | null }) {
  const { selectedNodeId, handleRowClick } = useRowSelection(
    run?.runId ?? null,
    onRowSelect,
  );

  if (loading) return <TimelineLoading />;
  if (error) return <TimelineError error={error} onRetry={onRetry} />;
  if (!timeline || timeline.rows.length === 0) return <TimelineEmpty run={run} />;
  return (
    <TimelineReport
      run={run}
      timeline={timeline}
      nodeLabels={nodeLabels}
      usualMs={usualMs}
      selectedNodeId={selectedNodeId}
      onRowClick={handleRowClick}
    />
  );
}

/**
 * One run's timeline: the figures, the secrets it used, the waterfall and the
 * selected node's card — everything the old timeline panel showed, minus its
 * frame. The waterfall is an `@container`: at 480px and up it is the familiar
 * single-line row (name, track, duration, status); narrower, each row is two
 * lines, with the track across the full width.
 *
 * `onRowSelect` fires when a row becomes selected and never when it is cleared,
 * so a caller can frame the node without also doing so on collapse.
 */
export function RunTimeline(props: RunTimelineViewProps) {
  const { run, className } = props;
  return (
    <div
      className={["space-y-4", className ?? "p-5"].filter(Boolean).join(" ")}
    >
      <TimelineBody {...props} timeline={run ? buildTimeline(run) : null} />
    </div>
  );
}
