import type { KeyValueListProps } from "../../types";

/**
 * Label/value rows: a `<dl>` with hairline separators. `inline` puts the key
 * left and the value right; `stacked` puts the key above the value for a
 * narrow side card. A missing value renders an en dash rather than an empty
 * cell.
 */
export function KeyValueList({ items, layout = "inline" }: KeyValueListProps) {
  return (
    <dl className="divide-y divide-border">
      {items.map((item, index) => {
        const value =
          item.value === null || item.value === undefined || item.value === ""
            ? "–"
            : item.value;

        return (
          <div
            key={`${item.label}-${index}`}
            className={[
              "flex gap-4 px-4 py-2.5",
              layout === "stacked"
                ? "flex-col gap-0.5"
                : "items-baseline justify-between",
            ].join(" ")}
          >
            <dt className="text-xs text-text-secondary">{item.label}</dt>
            <dd
              className={[
                "flex min-w-0 items-center gap-2 text-body text-text-primary tabular-nums",
                layout === "inline" ? "justify-end text-right" : "",
                item.mono ? "font-mono" : "",
                item.breakAll ? "break-all" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span className="min-w-0">{value}</span>
              {item.action !== undefined && (
                <span className="shrink-0">{item.action}</span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
