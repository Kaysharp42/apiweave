import { memo, useMemo } from "react";
import { useNodeConfigPatch } from "../../hooks/useNodeConfigPatch";
import { Clock } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { nodeInputClass } from "../atoms/flow/nodeControlClasses";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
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
      title={data.label ?? NODE_KIND_NAMES.delay}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      editable
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={typeChip}
      // The verb is the node's identity word and the duration is the figure:
      // "waits 1.5s", "waiting 1.5s", "waited 1.5s". `argumentFigure` keeps the
      // duration in DM Sans 600 tabular while the verb stays mono ink.
      restLine={{ operation: "waits", argument: humanLabel, argumentFigure: true }}
      activityLine={{
        operation: "waiting",
        argument: humanLabel,
        argumentFigure: true,
      }}
      resultSummary={{
        operation: "waited",
        argument: humanLabel,
        argumentFigure: true,
      }}
      // No metrics row: its one cell was the configured duration, which the
      // chip and the result line already say ("1.5s", "waited 1.5s").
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
