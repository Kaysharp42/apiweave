import { ConfirmDialog } from "../molecules/ConfirmDialog";
import useLeftOutStepsStore from "../../stores/LeftOutStepsStore";
import type { LeftOutStep } from "@shared/analysis/left_out_steps";

const NAMES_SHOWN = 5;

function nameList(labels: readonly string[]): string {
  const shown = labels.slice(0, NAMES_SHOWN);
  const rest = labels.length - NAMES_SHOWN;
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`;
  return shown.length <= 1
    ? shown.join("")
    : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** The sentence under the title: what a run skips, or how many. */
export function leftOutStepsMessage(steps: readonly LeftOutStep[]): string {
  if (steps.length === 1) {
    return `“${steps[0]!.label}” is not connected to Start, so a run skips it.`;
  }
  return `${steps.length} steps are not connected to Start, so a run skips them: ${nameList(steps.map((step) => step.label))}.`;
}

/**
 * Nothing will be sent: every step of this workflow is disconnected from Start.
 * Offers to wire the single clear case, or to show the step and let the user
 * decide, and lets them run anyway.
 */
export function LeftOutStepsDialog() {
  const { shown, close } = useLeftOutStepsStore();
  if (shown === null) return null;
  const canConnect = shown.onConnect !== null;
  const act = (action: () => void): void => {
    close();
    action();
  };
  return (
    <ConfirmDialog
      open
      onClose={close}
      title="Nothing will be sent"
      message={leftOutStepsMessage(shown.steps)}
      intent="warning"
      cancelLabel="Cancel"
      confirmLabel={canConnect ? "Connect it" : "Show it"}
      onConfirm={() => act(canConnect ? shown.onConnect! : shown.onShow)}
      secondaryLabel="Run anyway"
      onSecondary={() => act(shown.onRunAnyway)}
    />
  );
}
