import { Badge } from "../atoms/Badge";
import { formatRunIteration } from "../../utils/formatRunIteration";
import { CanvasToolbarRunButton } from "./CanvasToolbarRunButton";
import { CanvasToolbarRunMenu } from "./CanvasToolbarRunMenu";
import { CanvasToolbarRunWithData } from "./CanvasToolbarRunWithData";
import type { CanvasToolbarRunControlsProps } from "../../types";

/** The run controls: iteration, the data-file picker, Run/Cancel, and Run options. */
export function CanvasToolbarRunControls({
  onRun,
  onRunWithData,
  onLoad,
  onCancel,
  onRerunFailed,
  onRunFromFailedNode,
  isRunning,
  iteration,
  resumeOptions,
  isResumeLoading,
}: CanvasToolbarRunControlsProps) {
  return (
    <>
      {isRunning && iteration !== null && (
        <Badge
          variant="info"
          size="sm"
          className="shrink-0"
          aria-live="polite"
        >
          {formatRunIteration(iteration)}
        </Badge>
      )}

      {onRunWithData && (
        <CanvasToolbarRunWithData
          onRunWithData={onRunWithData}
          isRunning={isRunning}
        />
      )}

      <div className="flex shrink-0">
        <CanvasToolbarRunButton
          onRun={onRun}
          onCancel={onCancel}
          isRunning={isRunning}
        />

        <CanvasToolbarRunMenu
          isRunning={isRunning}
          resumeOptions={resumeOptions}
          isResumeLoading={isResumeLoading}
          onRerunFailed={onRerunFailed}
          onLoad={onLoad}
          onRunFromFailedNode={onRunFromFailedNode}
        />
      </div>
    </>
  );
}
