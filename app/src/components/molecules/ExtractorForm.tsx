import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import {
  INVALID_VARIABLE_NAME_MESSAGE,
  isValidVariableName,
} from "../../utils/extractorVariableName";
import type { ExtractorFormProps } from "../../types";

const RESPONSE_PATH_PREFIX = "response.body.";

/** A `$` JSONPath or `xpath:` expression is already rooted at the response; a bare field is not. */
export function normalizeExtractorPath(path: string): string {
  const trimmed = path.trim();
  return trimmed.startsWith("response.") ||
    trimmed.startsWith("$") ||
    trimmed.startsWith("xpath:")
    ? trimmed
    : `${RESPONSE_PATH_PREFIX}${trimmed}`;
}

export function ExtractorForm({ onAdd, existingNames = [] }: ExtractorFormProps) {
  const [variableName, setVariableName] = useState("");
  const [responsePath, setResponsePath] = useState("");

  const trimmedName = variableName.trim();
  const nameError =
    trimmedName === "" || isValidVariableName(trimmedName)
      ? undefined
      : INVALID_VARIABLE_NAME_MESSAGE;
  const canAdd = !nameError && trimmedName !== "" && responsePath.trim() !== "";

  const handleAdd = () => {
    if (!canAdd) return;
    onAdd(trimmedName, normalizeExtractorPath(responsePath));
    setVariableName("");
    setResponsePath("");
  };

  return (
    <div className="space-y-2 rounded-(--aw-radius-md) bg-surface-overlay p-3">
      <Input
        value={variableName}
        onChange={(event) => setVariableName(event.target.value)}
        placeholder="Variable name (e.g., token)"
        aria-label="Extractor variable name"
        size="xs"
        className="font-mono"
        {...(nameError ? { error: nameError } : {})}
        {...(!nameError && existingNames.includes(trimmedName)
          ? { helperText: `Replaces the existing "${trimmedName}".` }
          : {})}
      />
      <div className="flex items-center rounded-(--aw-radius-md) bg-well shadow-inset has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--aw-primary) has-[:focus-visible]:outline-offset-(--aw-focus-ring-offset)">
        <span className="select-none pl-2.5 font-mono text-xs text-text-muted">
          {RESPONSE_PATH_PREFIX}
        </span>
        <input
          value={responsePath}
          onChange={(event) => setResponsePath(event.target.value)}
          placeholder="data.name"
          aria-label="Extractor path after response.body"
          className="h-6 min-w-0 flex-1 rounded-(--aw-radius-md) bg-transparent px-1 font-mono text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-hidden"
        />
      </div>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        fullWidth
        onClick={handleAdd}
        disabled={!canAdd}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add extractor
      </Button>
    </div>
  );
}
