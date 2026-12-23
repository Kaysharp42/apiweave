import type { SettingRowTextProps } from "../../types";

/** The leading icon, title and description of a settings row. */
export function SettingRowText({
  title,
  description,
  icon: Icon,
  descriptionClassName,
  descriptionId,
}: SettingRowTextProps) {
  return (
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
          <p id={descriptionId} className={descriptionClassName}>
            {description}
          </p>
        )}
      </div>
    </div>
  );
}
