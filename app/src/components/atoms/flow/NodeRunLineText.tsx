import type { NodeRunLine } from "../../../types/NodeRunLine";
import type { NodeRunLineTextProps } from "../../../types/NodeRunLineTextProps";

const INK: Record<
  NonNullable<NodeRunLineTextProps["tone"]>,
  { operation: string; argument: string }
> = {
  run: { operation: "text-text-primary", argument: "text-text-secondary" },
  // The rest line's first word is the node's identity (`POST`, `waits`,
  // `click`), so it is ink weight 500; the remainder stays one step quieter.
  rest: {
    operation: "text-text-primary",
    argument: "text-(--aw-node-text-muted)",
  },
};

/** A sentence, not code: DM Sans, secondary ink, whatever the tone. */
const PROSE_CLASS = "font-sans text-text-secondary";

/** A figure (status code, count, duration): DM Sans 600, tabular. */
const FIGURE_CLASS = "font-sans font-semibold tabular-nums text-text-primary";

/**
 * One `NodeRunLine` as type: the operation, then the truncating argument.
 *
 * Shared by the run strip and `BaseNode`'s collapsed rest line so a line reads
 * in the same face wherever it paints. Four shapes:
 *
 * - code (`POST api.shop…`): mono, the operation weight 500 in ink;
 * - `figure` (`200 OK`): the operation is the figure, the argument reads as
 *   prose;
 * - `argumentFigure` (`waits 1.5s`): the verb stays the mono word and the
 *   figure is the argument;
 * - `prose` (`Waits for all branches`): the whole line in DM Sans.
 */
export function NodeRunLineText({
  line,
  tone = "run",
  className = "",
}: NodeRunLineTextProps) {
  const ink = INK[tone];
  if (line.wrap) {
    const whole = line.argument
      ? `${line.operation} ${line.argument}`
      : line.operation;
    return (
      <div
        className={["min-w-0 pr-2 text-xs leading-tight", PROSE_CLASS, className]
          .filter(Boolean)
          .join(" ")}
        title={whole}
      >
        <span className="line-clamp-2 wrap-anywhere">{whole}</span>
      </div>
    );
  }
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
        className={["shrink-0", operationClass(line, ink.operation)].join(" ")}
      >
        {line.operation}
      </span>
      {line.argument && (
        <span
          className={["truncate", argumentClass(line, ink.argument)].join(" ")}
          title={line.argument}
        >
          {line.argument}
        </span>
      )}
    </div>
  );
}

function operationClass(line: NodeRunLine, ink: string): string {
  if (line.prose) return PROSE_CLASS;
  // A figure operation is a number (status code, count), so it is sans even
  // though the line is otherwise code-like.
  if (line.figure) {
    return `font-sans font-semibold tabular-nums ${ink}`;
  }
  return `font-mono font-medium ${ink}`;
}

function argumentClass(line: NodeRunLine, ink: string): string {
  if (line.prose) return PROSE_CLASS;
  // A figure's remainder is a reason ("OK"), so it reads as prose; a
  // code-like remainder (a URL, a service id) stays mono.
  if (line.figure) return `font-sans ${ink}`;
  if (line.argumentFigure) return FIGURE_CLASS;
  return `font-mono ${ink}`;
}
