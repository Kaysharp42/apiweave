import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./atoms/Button";
import {
  NODE_ERROR_CLASS,
  NODE_SELECT_CLASS,
  nodeInputClass,
} from "./atoms/flow/nodeControlClasses";
import type { AssertionEditorProps } from "../types";
import type { AssertionValue } from "../types";

export default function AssertionEditor({
  value,
  onChange,
  onCancel,
  onSave,
}: AssertionEditorProps) {
  const local = value ?? {
    source: "prev",
    path: "",
    operator: "equals",
    expectedValue: "",
  };
  const { source, path, operator, expectedValue } = local;
  const inputRef = useRef<HTMLInputElement>(null);
  const pathErrorId = useId();
  const expectedErrorId = useId();
  const [errors, setErrors] = useState<{ path: string; expectedValue: string }>(
    { path: "", expectedValue: "" },
  );

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus();
  }, []);

  const validate = (): boolean => {
    const next = { path: "", expectedValue: "" };
    if (source !== "status") {
      if (["exists", "notExists"].includes(operator)) {
        if (!path || !path.trim()) next.path = "Path is required";
      } else {
        if (!path || !path.trim()) next.path = "Path is required";
        if (!expectedValue || !expectedValue.toString().trim())
          next.expectedValue = "Expected value is required";
      }
    }
    setErrors(next);
    return !next.path && !next.expectedValue;
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onCancel();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      if (validate()) onSave();
    }
  };

  const handleSave = () => {
    if (validate()) onSave();
  };

  return (
    <form className="space-y-2" onSubmit={(e) => e.preventDefault()}>
      <div className="grid grid-cols-2 gap-2">
        <select
          value={source}
          onChange={(e) =>
            onChange({
              ...local,
              source: e.target.value as AssertionValue["source"],
            })
          }
          onKeyDown={handleKey}
          aria-label="Assertion source"
          className={NODE_SELECT_CLASS}
        >
          <option value="prev">Previous node result</option>
          <option value="variables">Workflow variables</option>
          <option value="status">HTTP status code</option>
          <option value="cookies">Cookies</option>
          <option value="headers">Response headers</option>
        </select>
        <div>
          <input
            ref={inputRef}
            type="text"
            value={path}
            onChange={(e) => onChange({ ...local, path: e.target.value })}
            onKeyDown={handleKey}
            placeholder="path or name"
            aria-label="Assertion path or name"
            aria-invalid={errors.path ? true : undefined}
            aria-describedby={errors.path ? pathErrorId : undefined}
            className={nodeInputClass({
              invalid: Boolean(errors.path),
              mono: true,
            })}
          />
          {errors.path && (
            <div id={pathErrorId} className={NODE_ERROR_CLASS}>
              {errors.path}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <select
          value={operator}
          onChange={(e) =>
            onChange({
              ...local,
              operator: e.target.value as AssertionValue["operator"],
            })
          }
          onKeyDown={handleKey}
          aria-label="Assertion operator"
          className={NODE_SELECT_CLASS}
        >
          <option value="equals">Equals (==)</option>
          <option value="notEquals">Not equals (!=)</option>
          <option value="contains">Contains</option>
          <option value="notContains">Does not contain</option>
          <option value="gt">Greater than (&gt;)</option>
          <option value="gte">Greater than or equal (&gt;=)</option>
          <option value="lt">Less than (&lt;)</option>
          <option value="lte">Less than or equal (&lt;=)</option>
          <option value="count">Count (array length)</option>
          <option value="exists">Exists</option>
          <option value="notExists">Does not exist</option>
          <option value="matches">Matches regex</option>
          <option value="notMatches">Does not match regex</option>
          <option value="type">Is of type</option>
          <option value="matchesSchema">Matches JSON schema</option>
          <option value="matchesSnapshot">Matches snapshot</option>
        </select>

        {!["exists", "notExists"].includes(operator) ? (
          <div>
            <input
              type="text"
              value={expectedValue}
              onChange={(e) =>
                onChange({ ...local, expectedValue: e.target.value })
              }
              onKeyDown={handleKey}
              placeholder="expected value"
              aria-label="Assertion expected value"
              aria-invalid={errors.expectedValue ? true : undefined}
              aria-describedby={
                errors.expectedValue ? expectedErrorId : undefined
              }
              className={nodeInputClass({
                invalid: Boolean(errors.expectedValue),
                mono: true,
              })}
            />
            {errors.expectedValue && (
              <div id={expectedErrorId} className={NODE_ERROR_CLASS}>
                {errors.expectedValue}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center px-2 text-xs text-text-secondary">
            No value required
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="nodrag"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="xs"
          className="nodrag"
          onClick={handleSave}
        >
          Save
        </Button>
      </div>
    </form>
  );
}
