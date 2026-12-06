import type { DividerProps } from "../../types";

export function Divider({
  direction = "horizontal",
  text,
  className = "",
  ...rest
}: DividerProps) {
  if (direction === "vertical") {
    return (
      <div
        className={[
          "inline-flex h-full min-h-4 w-px items-center justify-center bg-border",
          text &&
            "bg-transparent text-xs text-text-muted before:h-full before:w-px before:bg-border after:h-full after:w-px after:bg-border",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...rest}
      >
        {text && (
          <span className="px-1 font-mono text-2xs">
            {text}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={[
        "flex w-full items-center text-xs text-text-muted",
        text ? "gap-2" : "h-px bg-border",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {text && (
        <>
          <span className="h-px flex-1 bg-border" />
          <span className="font-mono text-2xs">
            {text}
          </span>
          <span className="h-px flex-1 bg-border" />
        </>
      )}
    </div>
  );
}
