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

/** The text under the title: what is not connected, and what the buttons lead to. */
export function leftOutStepsMessage(steps: readonly LeftOutStep[], canConnect: boolean): string {
  if (steps.length > 1) {
    return `${steps.length} steps are not connected to Start: ${nameList(steps.map((step) => step.label))}. Run anyway skips all ${steps.length}.`;
  }
  const notConnected = `“${steps[0]!.label}” is not connected to Start.`;
  return canConnect
    ? `${notConnected} Connect it, then press Run again.`
    : `${notConnected} Run anyway skips it.`;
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
      message={leftOutStepsMessage(shown.steps, canConnect)}
      intent="warning"
      cancelLabel="Cancel"
      confirmLabel={canConnect ? "Connect it" : shown.steps.length === 1 ? "Show step" : "Show first step"}
      onConfirm={() => act(canConnect ? shown.onConnect! : shown.onShow)}
      secondaryLabel="Run anyway"
      onSecondary={() => act(shown.onRunAnyway)}
    />
  );
}
