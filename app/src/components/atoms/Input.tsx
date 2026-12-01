import React from "react";
import type { InputProps } from "../../types";
import { resolveInvalid, useFieldControlBinding } from "./fieldControlContext";
import {
  FIELD_BARE_CLASS,
  FIELD_CLASS,
  FIELD_ERROR_CLASS,
  FIELD_ERROR_TEXT_CLASS,
  FIELD_HINT_CLASS,
  FIELD_LABEL_CLASS,
} from "./fieldClasses";

/** 24 / 28 / 32 / 38px; 32px is the control height (DESIGN.md §5). */
const SIZE_CLASS: Record<NonNullable<InputProps["size"]>, string> = {
  xs: "h-6 px-2 text-xs",
  sm: "h-7 px-2.5 text-body",
  md: "h-8 px-2.5 text-body",
  lg: "h-9.5 px-3 text-body",
};

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      error,
      helperText,
      size = "md",
      variant = "field",
      className = "",
      id: externalId,
      ...rest
    },
    ref,
  ) => {
    const { id, describedBy, invalid } = useFieldControlBinding(externalId);
    const showsInvalid = resolveInvalid(
      rest["aria-invalid"],
      invalid || Boolean(error),
    );
    // The field's own message and the FormField hint are both part of the
    // control's description: an `error` used to replace the hint instead of
    // joining it, so the hint went unannounced.
    const descriptionIds = [
      error ? `${id}-error` : helperText ? `${id}-helper` : null,
      describedBy ?? null,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <div className="flex flex-col w-full">
        {label && (
          <label htmlFor={id} className={FIELD_LABEL_CLASS}>
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={id}
          className={[
            variant === "bare" ? FIELD_BARE_CLASS : FIELD_CLASS,
            SIZE_CLASS[size],
            showsInvalid ? FIELD_ERROR_CLASS : "",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
          aria-invalid={showsInvalid ? true : undefined}
          aria-describedby={descriptionIds || undefined}
          {...rest}
        />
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
  },
);

Input.displayName = "Input";
