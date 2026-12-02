import { memo, useMemo } from "react";
import { useNodeConfigPatch } from "../../hooks/useNodeConfigPatch";
import { Clock } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { nodeInputClass } from "../atoms/flow/nodeControlClasses";
import { formatDuration } from "../../utils/formatNodeMetrics";
import type { DelayNodeProps } from "../../types/DelayNodeProps";

const DelayNode = ({ id, data, selected }: DelayNodeProps) => {
  const patchConfig = useNodeConfigPatch(id);

  const duration = data.config?.duration ?? 1000;
  const humanLabel =
    duration >= 1000 ? `${(duration / 1000).toFixed(1)}s` : `${duration}ms`;

  const icon = useMemo(() => <Clock className="w-4 h-4" />, []);

  const typeChip = useMemo(
    () => <NodeChip title={`Waits ${humanLabel}`}>{humanLabel}</NodeChip>,
    [humanLabel],
  );

  const status = data.executionStatus ?? "idle";

  return (
    <BaseNode
      title={data.label ?? "Delay"}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={typeChip}
      // The duration is the figure, and `figure` styles the operation: so the
      // duration leads (`1.5s delay`, like `200 OK`) and the word follows.
      restLine={{ operation: humanLabel, argument: "delay", figure: true }}
      activityLine={{ operation: humanLabel, argument: "waiting", figure: true }}
      resultSummary={{ operation: humanLabel, argument: "waited", figure: true }}
      metrics={[{ label: "duration", value: formatDuration(duration) }]}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-[180px]"
    >
      {({ isExpanded }) =>
        isExpanded ? (
          <div className="p-3">
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                aria-label="Delay duration in milliseconds"
                className={nodeInputClass({ width: "flex-1" })}
                value={duration}
                onChange={(e) =>
                  patchConfig("duration", parseInt(e.target.value) || 0)
                }
                min="0"
              />
              <span className="text-xs font-medium text-text-secondary">
                ms
              </span>
            </div>
          </div>
        ) : null
      }
    </BaseNode>
  );
};

export default memo(DelayNode);
