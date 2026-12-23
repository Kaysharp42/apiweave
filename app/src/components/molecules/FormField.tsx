import { useCallback, useId, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { FormFieldProps } from "../../types";
import { FieldControlContext } from "../atoms/fieldControlContext";
import {
  FIELD_ERROR_TEXT_CLASS,
  FIELD_HINT_CLASS,
  FIELD_LABEL_CLASS,
} from "../atoms/fieldClasses";

/**
 * FormField — Reusable form field wrapper with label, hint, and error.
 *
 * The field owns the id its label points at and hands it to the control it
 * wraps through `FieldControlContext`, so `Input`, `TextArea`, `Select` and
 * `Toggle` are named by the label without either side passing an id, and the
 * one that took the id is marked invalid when the field has an error. When it
 * wraps several controls, only the first one registered takes the id (ids
 * are unique); the others need a name of their own (`aria-label`).
 *
 * Used by: NodeModal, AssertionConfig, DelayConfig, MergeConfig,
 * VariablesPanel, and all forms across the app.
 *
 * @param label — field label
 * @param hint — optional helper text below the field
 * @param error — optional error message (turns border red)
 * @param required — show required indicator
 * @param children — the input element (Input, TextArea, Select, etc.)
 * @param className — extra classes on the wrapper
 */
export function FormField({
  label,
  hint,
  error,
  required = false,
  children,
  className = "",
}: FormFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const describedBy = hint || error ? hintId : undefined;

  // Controls register in mount order; the first one still mounted owns the id.
  const registered = useRef<string[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const register = useCallback((key: string) => {
    registered.current = [...registered.current, key];
    setOwner((current) => current ?? key);
    return () => {
      registered.current = registered.current.filter((k) => k !== key);
      setOwner((current) =>
        current === key ? (registered.current[0] ?? null) : current,
      );
    };
  }, []);

  const field = useMemo(
    () => ({
      id,
      owner,
      register,
      invalid: error !== undefined && error !== "",
      ...(describedBy !== undefined ? { describedBy } : {}),
    }),
    [id, owner, register, describedBy, error],
  );

  return (
    <div className={`flex flex-col w-full ${className}`}>
      {label && (
        <label
          // Only when a control took the id: a `for` naming no element is invalid.
          htmlFor={owner !== null ? id : undefined}
          className={FIELD_LABEL_CLASS}
        >
          {label}
          {required && (
            <span className="ml-0.5 text-status-error" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      <FieldControlContext.Provider value={field}>
        {children}
      </FieldControlContext.Provider>

      {(error || hint) && (
        <span id={hintId} className={error ? FIELD_ERROR_TEXT_CLASS : FIELD_HINT_CLASS}>
          {error ? (
            <span className="flex items-center gap-1">
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              {error}
            </span>
          ) : (
            hint
          )}
        </span>
      )}
    </div>
  );
}
