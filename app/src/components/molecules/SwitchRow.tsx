import { useId, type MouseEvent } from "react";
import { Toggle } from "../atoms/Toggle";
import type { SwitchRowProps } from "../../types";

/** Clicks landing on one of these belong to the control, not the row. */
const INTERACTIVE = "a, button, input, select, textarea, label";

/**
 * A settings row whose control is a switch. The whole row is the hit target:
 * clicking its text toggles it, while a click on the switch (or any other
 * control in the row) is left to that control. The row itself is not
 * focusable — the switch is the tab stop. `bare` keeps ToggleSetting's old
 * dialog-form look: no padding, hover or row-click.
 *
 * Disabled dims neither the title nor the description: only the switch reads
 * as disabled, and the row takes a not-allowed cursor with no hover or click.
 */
export function SwitchRow({
  title,
  description,
  checked,
  onChange,
  disabled = false,
  icon: Icon,
  bare = false,
}: SwitchRowProps) {
  const descriptionId = useId();
  const rowIsTarget = !disabled && !bare;

  const handleRowClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!rowIsTarget) return;
    const target = event.target;
    if (target instanceof Element && target.closest(INTERACTIVE) !== null) {
      return;
    }
    onChange(!checked);
  };

  return (
    <div
      onClick={rowIsTarget ? handleRowClick : undefined}
      className={[
        "flex items-start justify-between gap-4",
        bare ? "" : "px-4 py-3",
        rowIsTarget
          ? "cursor-pointer transition-colors duration-chrome-fast ease-chrome hover:bg-surface-hover"
          : disabled
            ? // The text keeps full contrast; only the switch dims itself.
              "cursor-not-allowed"
            : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex min-w-0 items-start gap-2">
        {Icon !== undefined && (
          <Icon
            className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0">
          <span className="block text-body font-medium text-text-primary">
            {title}
          </span>
          {description !== undefined && (
            <p
              id={descriptionId}
              className={[
                "text-xs text-text-secondary",
                // bare keeps ToggleSetting's spacing and full-width text.
                bare ? "mt-1" : "mt-0.5 max-w-[64ch]",
              ].join(" ")}
            >
              {description}
            </p>
          )}
        </div>
      </div>

      <Toggle
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
        aria-label={title}
        aria-describedby={description !== undefined ? descriptionId : undefined}
      />
    </div>
  );
}
