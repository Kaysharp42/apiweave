import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./atoms/Button";
import {
  NODE_ERROR_CLASS,
  NODE_SELECT_CLASS,
  nodeInputClass,
} from "./atoms/flow/nodeControlClasses";
import { ASSERTION_SOURCES } from "../constants/assertionSources";
import type { AssertionValue } from "../types";
import type { AssertionEditorProps, AssertionTextFieldProps } from "../types";

const OPERATOR_LABELS: Record<AssertionValue["operator"], string> = {
  equals: "Equals (==)",
  notEquals: "Not equals (!=)",
  contains: "Contains",
  notContains: "Does not contain",
  gt: "Greater than (>)",
  gte: "Greater than or equal (>=)",
  lt: "Less than (<)",
  lte: "Less than or equal (<=)",
  count: "Count (array length)",
  exists: "Exists",
  notExists: "Does not exist",
  matches: "Matches regex",
  notMatches: "Does not match regex",
  type: "Is of type",
  matchesSchema: "Matches JSON schema",
  matchesSnapshot: "Matches snapshot",
};

function validateAssertion({
  source,
  path,
  operator,
  expectedValue,
}: AssertionValue): { path: string; expectedValue: string } {
  const next = { path: "", expectedValue: "" };
  if (source === "status") return next;
  if (!path || !path.trim()) next.path = "Path is required";
  if (
    !["exists", "notExists"].includes(operator) &&
    (!expectedValue || !expectedValue.toString().trim())
  ) {
    next.expectedValue = "Expected value is required";
  }
  return next;
}

/** A mono text input with its inline error, in the node-control style. */
function AssertionTextField({
  ref,
  className,
  value,
  onChange,
  onKeyDown,
  placeholder,
  ariaLabel,
  error,
  errorId,
}: AssertionTextFieldProps) {
  return (
    <div className={className}>
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={nodeInputClass({ invalid: Boolean(error), mono: true })}
      />
      {error && (
        <div id={errorId} className={NODE_ERROR_CLASS}>
          {error}
        </div>
      )}
    </div>
  );
}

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
    const next = validateAssertion(local);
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
          <AssertionTextField
            ref={inputRef}
            className="col-span-2"
            value={path}
            onChange={(next) => onChange({ ...local, path: next })}
            onKeyDown={handleKey}
            placeholder="path or name"
            ariaLabel="Assertion path or name"
            error={errors.path}
            errorId={pathErrorId}
          />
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
          {Object.entries(OPERATOR_LABELS).map(([operatorValue, label]) => (
            <option key={operatorValue} value={operatorValue}>
              {label}
            </option>
          ))}
        </select>

        {!["exists", "notExists"].includes(operator) ? (
          <AssertionTextField
            value={expectedValue}
            onChange={(next) => onChange({ ...local, expectedValue: next })}
            onKeyDown={handleKey}
            placeholder="expected value"
            ariaLabel="Assertion expected value"
            error={errors.expectedValue}
            errorId={expectedErrorId}
          />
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
