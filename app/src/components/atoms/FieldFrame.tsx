import type { FieldFrameProps } from "../../types";
import {
  FIELD_ERROR_TEXT_CLASS,
  FIELD_HINT_CLASS,
  FIELD_LABEL_CLASS,
} from "./fieldClasses";

/** The label above a text control and the error or hint beneath it. */
export function FieldFrame({
  id,
  label,
  error,
  helperText,
  children,
}: FieldFrameProps) {
  return (
    <div className="flex flex-col w-full">
      {label && (
        <label htmlFor={id} className={FIELD_LABEL_CLASS}>
          {label}
        </label>
      )}
      {children}
      {error && (
        <span className={FIELD_ERROR_TEXT_CLASS} id={`${id}-error`}>
          {error}
        </span>
      )}
      {!error && helperText && (
        <span className={FIELD_HINT_CLASS} id={`${id}-helper`}>
          {helperText}
        </span>
      )}
    </div>
  );
}
