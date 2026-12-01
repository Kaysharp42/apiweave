import type { SettingRowProps } from "../../types";

/**
 * A labelled control on one settings row: title and description on the left,
 * the control on the right (or under the text with `block`). The caller names
 * the control itself — `ButtonSelect label={title}`, `Segmented
 * ariaLabel={title}`, `Input aria-label={title}` — because those primitives
 * take no `id` a `<label htmlFor>` could reach.
 *
 * A disabled row keeps its title and description at full contrast: only the
 * control reads as disabled, and the row takes a not-allowed cursor.
 */
export function SettingRow({
  title,
  description,
  icon: Icon,
  control,
  block = false,
  disabled = false,
}: SettingRowProps) {
  return (
    <div
      className={[
        "flex px-4 py-3",
        block ? "flex-col gap-2" : "items-start justify-between gap-4",
        // Only the control reads as disabled: dimming the text failed
        // contrast (2.5:1) and told the reader less than it hid.
        disabled ? "cursor-not-allowed" : "",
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
            <p className="mt-0.5 max-w-[64ch] text-xs text-text-secondary">
              {description}
            </p>
          )}
        </div>
      </div>

      <div className={block ? "w-full" : "shrink-0"}>{control}</div>
    </div>
  );
}
