import type { IconSwitchProps } from "../../types";

/**
 * A two-position icon switch: a recessed well holding a raised key that slides
 * between the two icons. The materials are the same as `Toggle` and
 * `Segmented` — no border, no accent wash — so it reads as one control family.
 *
 * The position carries the state. Callers name it with `aria-label` (what it
 * switches, e.g. "Value type, row 1"), which overrides the value-label default:
 * the value alone ("Text", "File") does not say what it switches. The value
 * stays in `title`.
 */
export function IconSwitch({
  checked,
  onCheckedChange,
  checkedIcon,
  uncheckedIcon,
  checkedLabel,
  uncheckedLabel,
  disabled = false,
  className = "",
  ...rest
}: IconSwitchProps) {
  const label = checked ? checkedLabel : uncheckedLabel;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={[
        "relative inline-flex h-7 w-14 shrink-0 items-center rounded-full bg-well p-0.5 shadow-inset",
        "transition-[box-shadow,background-color] duration-chrome-fast ease-chrome",
        "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
        disabled
          ? "cursor-not-allowed opacity-50"
          : "cursor-pointer hover:bg-surface-overlay",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-2 text-text-muted"
      >
        {uncheckedIcon}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-2 text-text-muted"
      >
        {checkedIcon}
      </span>
      <span
        aria-hidden="true"
        className={[
          "pointer-events-none z-10 flex h-6 w-6 items-center justify-center rounded-full bg-key shadow-key transition-transform duration-chrome-fast ease-chrome motion-reduce:transition-none",
          checked
            ? "translate-x-7 text-text-primary"
            : "translate-x-0 text-text-secondary",
        ].join(" ")}
      >
        {checked ? checkedIcon : uncheckedIcon}
      </span>
    </button>
  );
}
