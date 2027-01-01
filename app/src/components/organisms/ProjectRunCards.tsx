import { Download, Play, Square } from "lucide-react";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ProjectRunItem } from "@shared/types/ProjectRunItem";
import { Button } from "../atoms/Button";
import { ActionMenu } from "../molecules/ActionMenu";
import { Card } from "../molecules/Card";
import { FigureStrip } from "../molecules/FigureStrip";
import { ListRow } from "../molecules/ListRow";
import { RowList } from "../molecules/RowList";
import { RunWaitingLine } from "../molecules/RunWaitingLine";
import { StatusBadge } from "../molecules/StatusBadge";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatDuration } from "../../utils/formatNodeMetrics";
import { formatTimestamp } from "../../utils/formatTimestamp";
import type { FigureItem, ProjectRunCardsProps } from "../../types";

/**
 * A project run's status through the shared map. Project statuses are a strict
 * subset of the run statuses, so this indexing is a compiler-checked key
 * lookup, not a cast.
 */
function statusBadge(status: ProjectRunItem["status"]) {
  return RUN_STATUS_BADGE[status];
}

/** The latest run as numbers: how many workflows, how they ended, how long it took. */
function runFigures(run: ProjectRun): FigureItem[] {
  const passed = run.items.filter((item) => item.status === "completed").length;
  const failed = run.items.filter((item) => item.status === "failed").length;
  const durationMs =
    run.finishedAt === null
      ? null
      : new Date(run.finishedAt).getTime() -
        new Date(run.startedAt).getTime();

  return [
    { label: "Workflows", value: String(run.items.length) },
    { label: "Passed", value: String(passed) },
    {
      label: "Failed",
      value: String(failed),
      ...(failed > 0 ? { tone: "error" as const } : {}),
    },
    { label: "Duration", value: formatDuration(durationMs) ?? "–" },
  ];
}

/**
 * The project's runs: the latest run with its per-workflow items, and the run
 * history once there is more than one. Both read one `useProjectRun` result;
 * the page above owns the environment picker and Run.
 */
export function ProjectRunCards({ run: state, onOpenRun, onWatch }: ProjectRunCardsProps) {
  const { selected, runs, selectRun, cancelRun, exportReport, environmentName } =
    state;

  if (selected === null) return null;

  const isFinished =
    selected.status !== "running" && selected.status !== "pending";

  return (
    <div className="space-y-4">
      <Card
        // A run picked from the history is not the latest one.
        title={selected === runs[0] ? "Latest run" : "Earlier run"}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge {...statusBadge(selected.status)} size="xs" />
            <span>
              {formatTimestamp(selected.startedAt)} ·{" "}
              {environmentName(selected.environmentId)}
              {selected.trigger === "schedule" ? " · Schedule" : ""}
            </span>
          </span>
        }
        flush
        headerActions={
          <>
            {selected.status === "running" && (
              <Button
                variant="secondary"
                intent="error"
                size="sm"
                icon={<Square className="h-3.5 w-3.5" />}
                onClick={() => void cancelRun(selected.projectRunId)}
              >
                Cancel
              </Button>
            )}
            {isFinished && (
              <Button
                variant="secondary"
                size="md"
                icon={<Play className="h-3.5 w-3.5" />}
                onClick={() => onWatch(selected.projectRunId)}
              >
                Watch
              </Button>
            )}
            {isFinished && (
              <ActionMenu
                label="Report"
                text="Report"
                icon={Download}
                items={[
                  {
                    label: "JUnit XML",
                    onSelect: () =>
                      void exportReport(selected.projectRunId, "junit"),
                  },
                  {
                    label: "HTML report",
                    onSelect: () =>
                      void exportReport(selected.projectRunId, "html"),
                  },
                ]}
              />
            )}
          </>
        }
      >
        <RunWaitingLine waitingFor={state.waitingFor} announce className="[&>*]:mx-4 [&>*]:mt-1 [&>*]:mb-2" />
        <div className="space-y-2">
          <div className="px-4 pt-1">
            <FigureStrip items={runFigures(selected)} />
          </div>
          <RowList ariaLabel="Workflows in this project run">
            {selected.items.map((item, index) => {
              const runId = item.runId;
              return (
                <ListRow
                  key={`${item.workflowId}-${index}`}
                  leading={
                    <span className="w-5 text-xs text-text-secondary tabular-nums">
                      {index + 1}
                    </span>
                  }
                  title={item.workflowName}
                  trailing={
                    <span className="flex items-center gap-3">
                      <span>{formatDuration(item.durationMs) ?? ""}</span>
                      <StatusBadge {...statusBadge(item.status)} size="xs" />
                    </span>
                  }
                  actions={
                    runId !== null ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => onOpenRun(item.workflowId, runId)}
                      >
                        Open run
                      </Button>
                    ) : (
                      // Reserve the button's width: a row with no run must keep
                      // its duration and badge on the same x as the others.
                      <Button
                        variant="ghost"
                        size="xs"
                        className="invisible"
                        aria-hidden="true"
                        tabIndex={-1}
                      >
                        Open run
                      </Button>
                    )
                  }
                />
              );
            })}
          </RowList>
        </div>
      </Card>

      {runs.length > 1 && (
        <Card title="Run history" flush>
          <RowList ariaLabel="Project runs">
            {runs.map((run) => {
              const passed = run.items.filter(
                (item) => item.status === "completed",
              ).length;
              return (
                <ListRow
                  key={run.projectRunId}
                  selected={run.projectRunId === selected.projectRunId}
                  onSelect={() => selectRun(run.projectRunId)}
                  leading={<StatusBadge {...statusBadge(run.status)} size="xs" />}
                  title={`${formatTimestamp(run.startedAt)} · ${environmentName(run.environmentId)}${run.trigger === "schedule" ? " · Schedule" : ""}`}
                  trailing={`${passed}/${run.items.length} passed`}
                />
              );
            })}
          </RowList>
        </Card>
      )}
    </div>
  );
}
