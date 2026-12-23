import { useCallback } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { TemplateInput } from "./TemplateAutocomplete";
import type { KeyValueEditorProps, KeyValuePair } from "../../types";

const EMPTY_PAIRS: KeyValuePair[] = [];

/**
 * An editable list of key/value rows (headers, query parameters, extractors):
 * a Name and a Value column of well fields, each row removable, with one ghost
 * "Add row" under them.
 */
export function KeyValueEditor({
  pairs = EMPTY_PAIRS,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  readOnly = false,
  className = "",
}: KeyValueEditorProps) {
  const updatePair = useCallback(
    (index: number, field: "key" | "value", newValue: string) => {
      const updated = pairs.map((pair, i) =>
        i === index ? { ...pair, [field]: newValue } : pair,
      );
      onChange(updated);
    },
    [pairs, onChange],
  );

  const addPair = useCallback(() => {
    onChange([...pairs, { key: "", value: "" }]);
  }, [pairs, onChange]);

  const removePair = useCallback(
    (index: number) => {
      onChange(pairs.filter((_, i) => i !== index));
    },
    [pairs, onChange],
  );

  return (
    <div className={["w-full", className].filter(Boolean).join(" ")}>
      <div className="mb-1 grid grid-cols-[1fr_1fr_auto] gap-1">
        <span className="truncate px-2 py-1 text-2xs font-medium text-text-secondary">
          Name
        </span>
        <span className="truncate px-2 py-1 text-2xs font-medium text-text-secondary">
          Value
        </span>
        <span className="w-8" />
      </div>

      {pairs.map((pair, index) => (
        <div key={index} className="mb-1 grid grid-cols-[1fr_1fr_auto] gap-1">
          <Input
            type="text"
            value={pair.key}
            onChange={(e) => updatePair(index, "key", e.target.value)}
            placeholder={keyPlaceholder}
            readOnly={readOnly}
            aria-label={`${keyPlaceholder} ${index + 1}`}
            size="sm"
            className="truncate font-mono text-xs"
          />
          <TemplateInput
            type="text"
            value={pair.value}
            onValueChange={(next) => updatePair(index, "value", next)}
            placeholder={valuePlaceholder}
            readOnly={readOnly}
            aria-label={`${valuePlaceholder} ${index + 1}`}
            size="sm"
            className="truncate font-mono text-xs"
          />
          {!readOnly && (
            <IconButton
              tooltip="Remove row"
              size="xs"
              variant="ghost"
              onClick={() => removePair(index)}
              className="text-text-muted hover:text-status-error"
              aria-label={`Remove row ${index + 1}`}
            >
              <Trash2 className="w-4 h-4" />
            </IconButton>
          )}
        </div>
      ))}

      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={addPair}
          className="mt-1 gap-1 text-text-secondary"
        >
          <Plus className="w-4 h-4" />
          Add row
        </Button>
      )}
    </div>
  );
}
