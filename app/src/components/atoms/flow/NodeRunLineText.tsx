import type { NodeRunLineTextProps } from "../../../types/NodeRunLineTextProps";

const INK: Record<
  NonNullable<NodeRunLineTextProps["tone"]>,
  { operation: string; argument: string }
> = {
  run: { operation: "text-text-primary", argument: "text-text-secondary" },
  rest: {
    operation: "text-text-secondary",
    argument: "text-(--aw-node-text-muted)",
  },
};

/**
 * One `NodeRunLine` as type: the operation, then the truncating argument.
 *
 * Shared by the run strip and `BaseNode`'s collapsed rest line so a line reads
 * in the same face wherever it paints — a `figure` operation (status code,
 * count, duration) is DM Sans 600 tabular, never mono, at rest as in a run.
 */
export function NodeRunLineText({
  line,
  tone = "run",
  className = "",
}: NodeRunLineTextProps) {
  const ink = INK[tone];
  return (
    <div
      className={[
        "flex items-baseline gap-1.5 text-xs leading-tight",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span
        className={[
          "shrink-0",
          ink.operation,
          line.figure ? "font-sans font-semibold tabular-nums" : "font-mono",
        ].join(" ")}
      >
        {line.operation}
      </span>
      {line.argument && (
        <span
          className={[
            "truncate",
            ink.argument,
            // A figure's remainder is a reason ("OK"), so it reads as prose; a
            // code-like remainder (a URL, a service id) stays mono.
            line.figure ? "" : "font-mono",
          ]
            .filter(Boolean)
            .join(" ")}
          title={line.argument}
        >
          {line.argument}
        </span>
      )}
    </div>
  );
}
