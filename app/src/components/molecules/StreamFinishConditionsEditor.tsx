import { AssertionOperatorSchema } from "@shared/zod-schemas/AssertionOperatorSchema";
import type { StreamFinishCondition } from "@shared/types/StreamFinishCondition";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { FormField } from "../molecules/FormField";
import { Notice } from "./Notice";
import ButtonSelect from "../ButtonSelect";
import type {
  SelectOption,
  StreamFinishConditionsEditorProps,
} from "../../types";

const OPERATOR_OPTIONS: SelectOption[] = AssertionOperatorSchema.options.map(
  (operator) => ({ label: operator, value: operator }),
);

/** A new, empty finish rule: the shape every stream panel adds when the author clicks "Add finish rule". */
export function emptyFinishCondition(): StreamFinishCondition {
  return { path: "data.status", operator: "equals", expectedValue: "" };
}

/**
 * The finish rules shared by every stream node (SSE, WebSocket, gRPC server
 * streaming): all rules must match one received message to close the listener
 * and activate its Complete output.
 */
export function StreamFinishConditionsEditor({
  conditions,
  onChange,
  hint,
  pathPlaceholder = "data.status",
}: StreamFinishConditionsEditorProps) {
  const update = (index: number, patch: Partial<StreamFinishCondition>) => {
    onChange(
      conditions.map((condition, currentIndex) =>
        currentIndex === index ? { ...condition, ...patch } : condition,
      ),
    );
  };
  return (
    <div className="space-y-4">
      <Notice tone="info">{hint}</Notice>
      {conditions.map((condition, index) => (
        <div
          key={index}
          className="space-y-3 rounded-(--aw-radius-md) bg-well p-3 shadow-inset"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Event path">
              <Input
                value={condition.path}
                onChange={(event) =>
                  update(index, { path: event.target.value })
                }
                placeholder={pathPlaceholder}
                className="font-mono"
              />
            </FormField>
            <FormField label="Operator">
              <ButtonSelect
                label="Operator"
                options={OPERATOR_OPTIONS}
                value={condition.operator}
                onChange={(operator) =>
                  update(index, {
                    operator: operator as StreamFinishCondition["operator"],
                  })
                }
                buttonClass="font-mono"
              />
            </FormField>
          </div>
          {condition.operator !== "exists" &&
            condition.operator !== "notExists" && (
              <FormField label="Expected value">
                <Input
                  value={
                    typeof condition.expectedValue === "string"
                      ? condition.expectedValue
                      : String(condition.expectedValue ?? "")
                  }
                  onChange={(event) =>
                    update(index, { expectedValue: event.target.value })
                  }
                  placeholder="completed"
                  className="font-mono"
                />
              </FormField>
            )}
          <Button
            variant="ghost"
            intent="error"
            size="xs"
            onClick={() =>
              onChange(
                conditions.filter((_, currentIndex) => currentIndex !== index),
              )
            }
          >
            Remove rule
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => onChange([...conditions, emptyFinishCondition()])}
      >
        Add finish rule
      </Button>
    </div>
  );
}
