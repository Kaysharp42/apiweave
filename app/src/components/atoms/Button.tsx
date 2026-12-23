import React from "react";
import { Loader2 } from "lucide-react";
import type { ButtonProps } from "../../types";
import {
  cancelActivation,
  withoutActivationHandlers,
  withoutHoverClasses,
} from "./softDisabled";

type ButtonIntent = NonNullable<ButtonProps["intent"]>;

/**
 * The label colour of an intent on a surface that is not its own: a raised
 * plate (secondary) or no surface at all (ghost). `default` is ink on a plate;
 * a ghost's default is secondary ink that steps up to ink under the pointer.
 */
const INTENT_TEXT: Record<Exclude<ButtonIntent, "default">, string> = {
  muted: "text-text-secondary hover:text-text-primary",
  success: "text-status-success",
  error: "text-status-error",
  warning: "text-status-warning",
  info: "text-status-info",
};

/** `primary`: the action's own colour, filled, with an inset top highlight. One per view. */
const PRIMARY_INTENT: Record<ButtonIntent, string> = {
  default: "bg-(--aw-primary) text-on-primary hover:bg-(--aw-primary-hover)",
  muted: "bg-text-secondary text-surface-raised hover:brightness-110",
  success: "bg-status-success text-surface-raised hover:brightness-110",
  error: "bg-status-error text-surface-raised hover:brightness-110",
  warning: "bg-status-warning text-surface-raised hover:brightness-110",
  info: "bg-status-info text-surface-raised hover:brightness-110",
};

/** `secondary`: a raised plate — every button that is not the view's one primary action. */
function secondaryClasses(intent: ButtonIntent): string {
  const text = intent === "default" ? "text-text-primary" : INTENT_TEXT[intent];
  return `bg-btn shadow-btn hover:bg-btn-hover ${text}`;
}

/** `ghost`: no plate until the pointer arrives; then a faint wash. */
function ghostClasses(intent: ButtonIntent): string {
  const text =
    intent === "default"
      ? "text-text-secondary hover:text-text-primary"
      : INTENT_TEXT[intent];
  return `bg-transparent hover:bg-glint ${text}`;
}

function variantClasses(
  variant: NonNullable<ButtonProps["variant"]>,
  intent: ButtonIntent,
): string {
  switch (variant) {
    case "primary":
      return `shadow-primary ${PRIMARY_INTENT[intent]}`;
    case "secondary":
      return secondaryClasses(intent);
    case "ghost":
      return ghostClasses(intent);
  }
}

/** A disabled button is dimmed and says so; one that can still explain itself keeps the pointer. */
function disabledClasses(isDisabled: boolean, softDisabled: boolean): string {
  if (!isDisabled) return "cursor-pointer";
  return softDisabled
    ? "opacity-50 cursor-not-allowed"
    : "opacity-50 cursor-not-allowed pointer-events-none";
}

/** Heights 24 / 28 / 32 / 38px; 32px is the control height (DESIGN.md §5). */
const SIZE_CLASSES: Record<NonNullable<ButtonProps["size"]>, string> = {
  xs: "h-6 px-2 gap-1.5 text-xs",
  sm: "h-7 px-2.5 gap-1.5 text-body",
  md: "h-8 px-3 gap-2 text-body",
  lg: "h-9.5 px-4 gap-2 text-body",
};

/** The button's whole class list, in one place so the component body stays a rendering. */
function buttonClassName(
  variant: NonNullable<ButtonProps["variant"]>,
  intent: ButtonIntent,
  size: NonNullable<ButtonProps["size"]>,
  isDisabled: boolean,
  softDisabled: boolean,
  fullWidth: boolean,
  extra: string,
): string {
  const surface = variantClasses(variant, intent);
  return [
    "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-(--aw-radius-md) border-0 font-medium",
    "transition-[background,box-shadow,color,filter] duration-chrome-fast ease-chrome",
    "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
    SIZE_CLASSES[size],
    softDisabled ? withoutHoverClasses(surface) : surface,
    disabledClasses(isDisabled, softDisabled),
    fullWidth ? "w-full" : "",
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      children,
      variant = "primary",
      intent = "default",
      size = "md",
      loading = false,
      disabled = false,
      fullWidth = false,
      icon,
      className = "",
      type = "button",
      onClick,
      ...rest
    },
    ref,
  ) => {
    const isDisabled = disabled || loading;
    // A disabled button with a title stays hoverable and focusable so the
    // title can say why; see softDisabled.ts.
    const softDisabled = isDisabled && Boolean(rest.title);

    return (
      <button
        ref={ref}
        type={type}
        className={buttonClassName(
          variant,
          intent,
          size,
          isDisabled,
          softDisabled,
          fullWidth,
          className,
        )}
        disabled={isDisabled && !softDisabled}
        aria-disabled={softDisabled || undefined}
        aria-busy={loading}
        onClick={softDisabled ? cancelActivation : onClick}
        {...(softDisabled ? withoutActivationHandlers(rest) : rest)}
      >
        {loading ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          icon
        )}
        {children}
      </button>
    );
  },
);

Button.displayName = "Button";
