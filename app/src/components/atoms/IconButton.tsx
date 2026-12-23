import React from "react";
import { Tooltip } from "./Tooltip";
import type { IconButtonProps } from "../../types";
import {
  cancelActivation,
  withoutActivationHandlers,
  withoutHoverClasses,
} from "./softDisabled";

/** 24 / 30 / 32 / 38px squares. 30px is the row-action button; 32px matches a control. */
const SIZE_CLASS: Record<NonNullable<IconButtonProps["size"]>, string> = {
  xs: "h-6 w-6 text-xs",
  sm: "h-7.5 w-7.5 text-body",
  md: "h-8 w-8 text-body",
  lg: "h-9.5 w-9.5 text-body",
};

/**
 * `ghost` is the default: no plate, a faint wash under the pointer. `primary`
 * and `secondary` match Button's. A status variant colours the glyph and
 * washes in its own hue — it reports, it is not a filled call to action.
 */
const VARIANT_CLASS: Record<NonNullable<IconButtonProps["variant"]>, string> = {
  ghost: "text-text-secondary hover:bg-glint hover:text-text-primary",
  primary:
    "bg-(--aw-primary) text-on-primary shadow-primary hover:bg-(--aw-primary-hover)",
  secondary: "bg-btn text-text-primary shadow-btn hover:bg-btn-hover",
  success: "text-status-success hover:bg-status-success/10",
  error: "text-status-error hover:bg-status-error/10",
  warning: "text-status-warning hover:bg-status-warning/10",
  info: "text-status-info hover:bg-status-info/10",
};

/** A disabled button is dimmed and says so; one that can still explain itself keeps the pointer. */
function disabledClasses(disabled: boolean, softDisabled: boolean): string {
  if (!disabled) return "cursor-pointer";
  return softDisabled ? "cursor-not-allowed opacity-50" : "cursor-not-allowed opacity-50 pointer-events-none";
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      children,
      tooltip,
      size = "sm",
      variant = "ghost",
      className = "",
      disabled = false,
      onClick,
      ...rest
    },
    ref,
  ) {
    // A disabled button with a tooltip stays hoverable and focusable so the
    // tooltip can say why; see softDisabled.ts.
    const softDisabled = disabled && Boolean(tooltip || rest.title);
    const variantClasses = VARIANT_CLASS[variant];

    const buttonClassName = [
      "inline-flex shrink-0 items-center justify-center rounded-(--aw-radius-md) border-0",
      "transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
      "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
      SIZE_CLASS[size],
      softDisabled ? withoutHoverClasses(variantClasses) : variantClasses,
      disabledClasses(disabled, softDisabled),
      className,
    ]
      .filter(Boolean)
      .join(" ");

    const button = (
      <button
        ref={ref}
        type="button"
        className={buttonClassName}
        disabled={disabled && !softDisabled}
        aria-disabled={softDisabled || undefined}
        onClick={softDisabled ? cancelActivation : onClick}
        aria-label={tooltip}
        {...(softDisabled ? withoutActivationHandlers(rest) : rest)}
      >
        {children}
      </button>
    );

    if (!tooltip) return button;

    return (
      <Tooltip content={tooltip}>
        {button}
      </Tooltip>
    );
  },
);

