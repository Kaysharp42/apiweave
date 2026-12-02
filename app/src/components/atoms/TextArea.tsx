import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useEffect,
} from "react";
import type { TextAreaProps } from "../../types";
import { resolveInvalid, useFieldControlBinding } from "./fieldControlContext";
import {
  FIELD_BARE_CLASS,
  FIELD_CLASS,
  FIELD_ERROR_CLASS,
  FIELD_ERROR_TEXT_CLASS,
  FIELD_HINT_CLASS,
  FIELD_LABEL_CLASS,
} from "./fieldClasses";

const SIZE_CLASSES: Record<NonNullable<TextAreaProps["size"]>, string> = {
  xs: "px-2 py-1 text-xs",
  sm: "px-2.5 py-1.5 text-body",
  md: "px-2.5 py-1.5 text-body",
  lg: "px-3 py-2 text-body",
};

function buildTextAreaClassName(
  size: NonNullable<TextAreaProps["size"]>,
  variant: NonNullable<TextAreaProps["variant"]>,
  invalid: boolean,
  autoResize: boolean,
  className: string,
): string {
  return [
    variant === "bare" ? FIELD_BARE_CLASS : FIELD_CLASS,
    SIZE_CLASSES[size],
    invalid ? FIELD_ERROR_CLASS : "",
    autoResize ? "resize-none overflow-hidden" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

// The ref is forwarded from the inner element rather than replacing it: the
// auto-resize measurement needs the textarea itself.
export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function TextArea(
    {
      label,
      error,
      helperText,
      size = "md",
      variant = "field",
      autoResize = false,
      className = "",
      id: externalId,
      value,
      onChange,
      ...rest
    },
    forwardedRef,
  ) {
    const { id, describedBy, invalid } = useFieldControlBinding(externalId);
    const showsInvalid = resolveInvalid(
      rest["aria-invalid"],
      invalid || Boolean(error),
    );
    const ref = useRef<HTMLTextAreaElement>(null);
    useImperativeHandle(forwardedRef, () => ref.current!, []);
    // Same contract as Input: the control's own message has an id, and a
    // FormField hint stays in the description beside it.
    const descriptionIds = [
      error ? `${id}-error` : helperText ? `${id}-helper` : null,
      describedBy ?? null,
    ]
      .filter(Boolean)
      .join(" ");

    useEffect(() => {
      if (autoResize && ref.current) {
        ref.current.style.height = "auto";
        ref.current.style.height = `${ref.current.scrollHeight}px`;
      }
    }, [value, autoResize]);

    return (
      <div className="flex flex-col w-full">
        {label && (
          <label htmlFor={id} className={FIELD_LABEL_CLASS}>
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={id}
          value={value}
          onChange={onChange}
          className={buildTextAreaClassName(
            size,
            variant,
            showsInvalid,
            autoResize,
            className,
          )}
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
