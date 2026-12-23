import type { SegmentedProps } from "../../types";

const SEGMENT_SIZE: Record<NonNullable<SegmentedProps<string>["size"]>, string> = {
  sm: "h-6 min-w-9 px-2 text-xs",
  md: "h-7 min-w-11 px-2.5 text-body",
};

/**
 * One value out of a few, every option in view (DESIGN.md §5): a recessed
 * well holding the segments, the chosen one a raised key in ink, the rest in
 * secondary ink. Each segment is a toggle button (`aria-pressed`) in a named
 * group, so a reader hears what is chosen and what else there is. It wraps
 * when it runs out of room rather than scrolling.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "md",
  mono = false,
  disabled = false,
  className = "",
}: SegmentedProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full flex-wrap gap-0.5 rounded-(--aw-radius-md) bg-well p-0.75 shadow-inset ${className}`}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const isDisabled = disabled || option.disabled === true;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            disabled={isDisabled}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={[
              "inline-flex flex-[1_0_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-(--aw-radius-sm) font-medium",
              "transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
              "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
              "disabled:cursor-not-allowed disabled:opacity-40",
              SEGMENT_SIZE[size],
              mono ? "font-mono" : "",
              selected
                ? "bg-key text-text-primary shadow-key"
                : "text-text-secondary enabled:hover:text-text-primary",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {option.icon !== undefined && (
              <span className="inline-flex shrink-0 [&_svg]:size-3.5" aria-hidden="true">
                {option.icon}
              </span>
            )}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
