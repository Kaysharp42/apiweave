import { Globe, Settings } from "lucide-react";
import ButtonSelect from "../ButtonSelect";
import { buildEnvironmentOptions } from "./canvasToolbarUtils";
import type { CanvasToolbarEnvironmentPickerProps } from "../../types";

/**
 * The environment picker.
 *
 * The first control allowed to give ground. Everything else in the bar is
 * `shrink-0`; at the labelled and icon tiers the environment name truncates
 * instead of the Run button being pushed off the edge, and at the last tier
 * the name goes entirely and the picker becomes a globe.
 */
export function CanvasToolbarEnvironmentPicker({
  environments,
  selectedEnvironment,
  onEnvironmentChange,
  onEnvironmentSettings,
  showLabel,
  workflowId,
}: CanvasToolbarEnvironmentPickerProps) {
  return (
    <ButtonSelect
      key={`env-select-${workflowId ?? ""}`}
      options={buildEnvironmentOptions(environments)}
      value={selectedEnvironment}
      onChange={onEnvironmentChange}
      placeholder="No environment"
      label="Environment"
      action={{
        label: "Environment settings",
        icon: <Settings className="size-3.5" />,
        onSelect: onEnvironmentSettings,
      }}
      iconOnly={!showLabel}
      icon={<Globe className="w-4 h-4" />}
      containerClass={showLabel ? "min-w-24 max-w-56" : "shrink-0"}
    />
  );
}
