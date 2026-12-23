import { Info } from "lucide-react";
import { Input } from "../atoms/Input";
import { TemplateInput } from "../molecules/TemplateAutocomplete";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { SwitchRow } from "../molecules/SwitchRow";
import { WORKFLOW_CALL_FOR_EACH_MAX_CONCURRENCY } from "@shared/zod-schemas/WorkflowCallForEachSchema";
import type { WorkflowCallForEach } from "../../types";
import { MonoInputField } from "./MonoInputField";
import { createCardIcon } from "./createCardIcon";

const InfoCardIcon = createCardIcon(Info);

/** Index variable is optional: an empty field drops the key rather than storing "". */
function withIndexVariable(
  forEach: WorkflowCallForEach,
  indexVariable: string,
): WorkflowCallForEach {
  const { indexVariable: _drop, ...rest } = forEach;
  void _drop;
  return indexVariable ? { ...rest, indexVariable } : rest;
}

function ForEachFields({
  forEach,
  onChange,
}: {
  forEach: WorkflowCallForEach;
  onChange: (next: WorkflowCallForEach) => void;
}) {
  const patch = (change: Partial<WorkflowCallForEach>) =>
    onChange({ ...forEach, ...change });
  return (
    <>
      <div className="space-y-3 px-4 pt-1 pb-3">
        <FormField
          label="Items"
          hint="A placeholder or JSON array literal that resolves to the items to iterate."
        >
          <TemplateInput
            value={forEach.items}
            onValueChange={(value) => patch({ items: value })}
            size="sm"
            className="font-mono"
            placeholder="{{variables.userIds}}"
          />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <MonoInputField
            label="Item variable"
            hint="The child variable receiving the current item."
            value={forEach.itemVariable}
            onChange={(itemVariable) => patch({ itemVariable })}
            size="sm"
            placeholder="userId"
          />
          <MonoInputField
            label="Index variable"
            hint="Optional; the item's zero-based index."
            value={forEach.indexVariable ?? ""}
            onChange={(value) => onChange(withIndexVariable(forEach, value))}
            size="sm"
            placeholder="index"
          />
        </div>
        <FormField
          label="Concurrency"
          hint="How many iterations run at once, from 1 to 16."
        >
          <Input
            type="number"
            min={1}
            max={WORKFLOW_CALL_FOR_EACH_MAX_CONCURRENCY}
            value={forEach.concurrency ?? 1}
            onChange={(event) =>
              patch({
                concurrency: Math.min(
                  Math.max(Number(event.target.value) || 1, 1),
                  WORKFLOW_CALL_FOR_EACH_MAX_CONCURRENCY,
                ),
              })
            }
          />
        </FormField>
      </div>
      <SwitchRow
        title="Stop on failure"
        description="Stop the remaining iterations when one item fails."
        checked={forEach.stopOnFailure ?? true}
        onChange={(next) => patch({ stopOnFailure: next })}
      />
    </>
  );
}

/** The Call workflow node's "run once per item" card; `undefined` is off. */
export function WorkflowCallForEachCard({
  forEach,
  onChange,
}: {
  forEach: WorkflowCallForEach | undefined;
  onChange: (next: WorkflowCallForEach | undefined) => void;
}) {
  return (
    <Card title="For each" icon={InfoCardIcon} flush headingLevel={3}>
      <SwitchRow
        title="Run once per item"
        description="Call the target workflow once for every item in a list."
        checked={forEach !== undefined}
        onChange={(enabled) =>
          onChange(enabled ? { items: "", itemVariable: "" } : undefined)
        }
      />
      {forEach && <ForEachFields forEach={forEach} onChange={onChange} />}
    </Card>
  );
}
