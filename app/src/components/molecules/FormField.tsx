import { useId } from "react";
import { AlertTriangle } from "lucide-react";
import type { FormFieldProps } from "../../types";
import {
  FIELD_ERROR_TEXT_CLASS,
  FIELD_HINT_CLASS,
  FIELD_LABEL_CLASS,
} from "../atoms/fieldClasses";

/**
 * FormField — Reusable form field wrapper with label, hint, and error.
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

  return (
    <div className={`flex flex-col w-full ${className}`}>
      {label && (
        <label htmlFor={id} className={FIELD_LABEL_CLASS}>
          {label}
          {required && (
            <span className="ml-0.5 text-status-error" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      <div id={id} aria-describedby={hint || error ? hintId : undefined}>
        {children}
      </div>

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
