import React from "react";
import type { InputProps } from "../../types";
import { resolveInvalid, useFieldControlBinding } from "./fieldControlContext";
import { FieldFrame } from "./FieldFrame";
import { fieldDescriptionIds } from "./fieldDescription";
import {
  FIELD_BARE_CLASS,
  FIELD_CLASS,
  FIELD_ERROR_CLASS,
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
    const descriptionIds = fieldDescriptionIds(id, error, helperText, describedBy);

    return (
      <FieldFrame id={id} label={label} error={error} helperText={helperText}>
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
          aria-describedby={descriptionIds}
          {...rest}
        />
      </FieldFrame>
    );
  },
);

Input.displayName = "Input";
