import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./atoms/Button";
import {
  NODE_ERROR_CLASS,
  NODE_SELECT_CLASS,
  nodeInputClass,
} from "./atoms/flow/nodeControlClasses";
import { ASSERTION_SOURCES } from "../constants/assertionSources";
import type { AssertionValue } from "../types";
import type { AssertionEditorProps } from "../types";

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
  const sourceRef = useRef<HTMLSelectElement>(null);
  const pathErrorId = useId();
  const expectedErrorId = useId();
  const [errors, setErrors] = useState<{ path: string; expectedValue: string }>(
    { path: "", expectedValue: "" },
  );

  useEffect(() => {
    // A status row has no path field; focus the source select instead so the
    // editor still lands on something editable.
    (inputRef.current ?? sourceRef.current)?.focus();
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
          ref={sourceRef}
          value={source}
          onChange={(e) => {
            const next = e.target.value as AssertionValue["source"];
            // `status` reads the code itself, so a stored path would be dead
            // data — clear it when the source moves there.
            if (next === "status") {
              setErrors((previous) => ({ ...previous, path: "" }));
            }
            onChange({
              ...local,
              source: next,
              ...(next === "status" ? { path: "" } : {}),
            });
          }}
          onKeyDown={handleKey}
          aria-label="Assertion source"
          // The source names the template it reads (`Previous node result
          // (prev.*)`), so it needs the whole row; half of a node's width cut
          // the label to `Previous node resu…`.
          className={`${NODE_SELECT_CLASS} col-span-2`}
        >
          {ASSERTION_SOURCES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {source !== "status" && (
          <div className="col-span-2">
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
        )}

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
