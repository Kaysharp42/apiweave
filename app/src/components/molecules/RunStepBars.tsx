import type { RunStepBarsProps } from "../../types/RunStepBarsProps";
import { isSlowStep, stepText } from "../../utils/runWorkflowDetailText";

/**
 * One run's steps as segments of a single track, in the order they finished,
 * each as long as the step took. The track stands for the same duration on
 * every row, so a run that took longer reaches further. A failed step is in
 * the error ink and a step well over its usual time in the warning ink; the
 * run's own glyph and text carry the failure, and each segment names itself in
 * its tooltip and in the track's accessible name.
 */
export function RunStepBars({ steps, scaleMs, stepLabel }: RunStepBarsProps) {
  if (steps.length === 0 || scaleMs <= 0) return <span aria-hidden="true" />;
  const summary = steps.map((step) => {
    const text = stepText(step, stepLabel(step.nodeId));
    return isSlowStep(step) ? `${text}, slower than usual` : text;
  });

  return (
    <span role="img" aria-label={`Steps: ${summary.join("; ")}`} className="flex h-1.5 min-w-0 items-stretch gap-px overflow-hidden rounded-full">
      {steps.map((step, index) => {
        const tone = step.status === "failed" ? "bg-status-error" : isSlowStep(step) ? "bg-status-warning" : "bg-status-success/70";
        return (
          <span
            key={`${step.nodeId}-${step.order}`}
            title={summary[index]}
            className={`min-w-px shrink-0 ${tone}`}
            style={{ width: `${Math.min(100, (step.durationMs / scaleMs) * 100)}%` }}
          />
        );
      })}
    </span>
  );
}
