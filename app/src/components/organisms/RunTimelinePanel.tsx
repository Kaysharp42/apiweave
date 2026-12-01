import { useEffect, useState } from "react";
import { Activity, Lock } from "lucide-react";
import type { Run as SharedRun } from "@shared/types/Run";
import { apiweave, IpcError } from "../../utils/apiweaveClient";
import {
  buildTimeline,
  formatTimelineDuration,
} from "../../utils/runTimeline";
import { nodeResultBadge, RUN_STATUS_BADGE } from "../../constants/runStatus";
import { Modal } from "../molecules/Modal";
import { StatusBadge } from "../molecules/StatusBadge";
import { EmptyState } from "../molecules/EmptyState";
import { Badge } from "../atoms/Badge";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { FigureStrip } from "../molecules/FigureStrip";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { SecretResolutionIndicator } from "../molecules/SecretResolutionIndicator";
import type {
  FigureItem,
  KeyValueItem,
  RunTimelineProps,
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

/** Split a formatted duration so the figure keeps its unit at the smaller size. */
function durationFigure(ms: number): { value: string; unit: string } {
  const text = formatTimelineDuration(ms);
  const unit = text.endsWith("ms") ? "ms" : "s";
  return { value: text.slice(0, text.length - unit.length), unit };
}

export function RunTimelinePanel({
  isOpen,
  onClose,
  workspaceId,
  runId,
  nodeLabels,
}: RunTimelineProps) {
  const [run, setRun] = useState<SharedRun | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !workspaceId || !runId) {
      setRun(null);
      setError(null);
      setSelectedNodeId(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiweave
      .runs.get(workspaceId, runId)
      .then((r) => {
        if (!cancelled) setRun(r as unknown as SharedRun);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof IpcError ? e.message : "Failed to load run");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, runId]);

  const timeline = run ? buildTimeline(run) : null;
  const resolvedSecrets = run?.resolvedSecrets ?? [];
  const selected = timeline?.rows.find((r) => r.nodeId === selectedNodeId) ?? null;

  const labelFor = (nodeId: string): string | undefined => nodeLabels?.[nodeId];

  const failedCount =
    timeline?.rows.filter((row) => row.status === "failed").length ?? 0;
  const figures: FigureItem[] = timeline
    ? [
        // A run still in flight has no duration yet; "0ms" would read as done.
        typeof run?.duration === "number"
          ? { label: "Duration", ...durationFigure(run.duration) }
          : { label: "Duration", value: "—" },
        { label: "Nodes", value: String(timeline.rows.length) },
        {
          label: "Failed",
          value: String(failedCount),
          ...(failedCount > 0 ? { tone: "error" as const } : {}),
        },
        { label: "Secrets", value: String(resolvedSecrets.length) },
      ]
    : [];

  const selectedLabel = selected ? labelFor(selected.nodeId) : undefined;
  const selectedItems: KeyValueItem[] =
    selected === null
      ? []
      : [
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

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Run timeline"
      size="xl"
      headerExtra={
        run ? (
          <StatusBadge {...RUN_STATUS_BADGE[run.status]} size="xs" />
        ) : undefined
      }
    >
      <div className="space-y-4 p-5">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16">
            <Spinner size="lg" />
            <span className="text-body text-text-secondary">Loading run…</span>
          </div>
        ) : error ? (
          <EmptyState title="Could not load run" description={error} />
        ) : !timeline || timeline.rows.length === 0 ? (
          <EmptyState
            icon={
              <Activity
                className="h-12 w-12 text-text-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            }
            title="No execution data"
            description="Run the workflow to populate the timeline."
          />
        ) : (
          <>
            <FigureStrip items={figures} />

            {resolvedSecrets.length > 0 && (
              <Card
                title="Secrets used"
                description="Values are never shown."
                headingLevel={3}
              >
                <div className="flex flex-wrap gap-1.5">
                  {resolvedSecrets.map((secret) => (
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
                        {secret.resolved
                          ? ` · ${secret.scopeType}`
                          : " · missing"}
                      </span>
                    </Badge>
                  ))}
                </div>
              </Card>
            )}

            <Card title="Waterfall" flush headingLevel={3}>
              {/* The axis uses the rows' columns, so its ends sit on the track's. */}
              <div
                aria-hidden="true"
                className="flex items-center gap-3 px-4 pt-2 pb-1 font-mono text-2xs text-text-secondary tabular-nums"
              >
                <span className="w-36 shrink-0" />
                <span className="flex min-w-0 flex-1 justify-between">
                  <span>0ms</span>
                  <span>{formatTimelineDuration(timeline.totalMs)}</span>
                </span>
                <span className="w-16 shrink-0" />
                <span className="w-24 shrink-0" />
              </div>
              {timeline.rows.map((row: TimelineRow) => {
                const leftPct =
                  row.offsetMs !== null
                    ? (row.offsetMs / timeline.totalMs) * 100
                    : 0;
                const widthPct = Math.max(2, (row.widthMs / timeline.totalMs) * 100);
                const selectedRow = row.nodeId === selectedNodeId;
                const label = labelFor(row.nodeId);
                return (
                  <button
                    type="button"
                    key={row.nodeId}
                    onClick={() =>
                      setSelectedNodeId(selectedRow ? null : row.nodeId)
                    }
                    aria-pressed={selectedRow}
                    className={[
                      "flex w-full items-center gap-3 px-4 py-1.5 text-left transition-colors",
                      "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2",
                      selectedRow
                        ? "bg-surface-hover"
                        : "hover:bg-surface-hover",
                    ].join(" ")}
                  >
                    <span
                      title={row.nodeId}
                      className={[
                        "w-36 shrink-0 truncate text-body",
                        label === undefined
                          ? "font-mono text-text-secondary"
                          : "font-medium text-text-primary",
                      ].join(" ")}
                    >
                      {label ?? row.nodeId}
                    </span>
                    <div className="relative h-3 min-w-0 flex-1 rounded-(--aw-radius-sm) bg-well shadow-inset">
                      <div
                        className={`absolute inset-y-0 rounded-(--aw-radius-sm) ${rowColor(row.status)}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right font-mono text-2xs text-text-secondary tabular-nums">
                      {formatTimelineDuration(row.duration)}
                    </span>
                    {/* A fixed column, so every row's track has the same width
                        and bars line up on one time axis. */}
                    <span className="flex w-24 shrink-0 justify-end overflow-hidden">
                      <StatusBadge {...nodeResultBadge(row.status)} size="xs" />
                    </span>
                  </button>
                );
              })}
            </Card>

            {selected && (
              <Card
                title={selectedLabel ?? selected.nodeId}
                description={
                  selectedLabel !== undefined ? (
                    <span className="font-mono">{selected.nodeId}</span>
                  ) : undefined
                }
                flush
                headingLevel={3}
              >
                <KeyValueList items={selectedItems} />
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
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
