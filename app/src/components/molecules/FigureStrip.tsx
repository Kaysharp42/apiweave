import type { FigureStripProps } from "../../types";

const TONE_CLASS = {
  success: "text-status-success",
  error: "text-status-error",
  running: "text-status-running",
} as const;

/**
 * Run summaries as numbers: a label above a 30px tabular figure, with an
 * optional unit after it and a meta line under it. Two to a row under 560px
 * of container width, up to four above.
 */
export function FigureStrip({ items }: FigureStripProps) {
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-4 @[560px]:grid-flow-col @[560px]:grid-cols-none @[560px]:auto-cols-fr">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <p className="text-xs text-text-secondary">{item.label}</p>
            <p
              className={[
                "mt-0.5 text-figure font-semibold tabular-nums",
                item.tone !== undefined ? TONE_CLASS[item.tone] : "text-text-primary",
              ].join(" ")}
            >
              {item.value}
              {item.unit !== undefined && (
                <span className="ml-1 text-body font-normal text-text-secondary">
                  {item.unit}
                </span>
              )}
            </p>
            {item.meta !== undefined && (
              <p className="mt-0.5 text-xs text-text-secondary">{item.meta}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
