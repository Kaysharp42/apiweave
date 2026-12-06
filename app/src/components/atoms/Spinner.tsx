import { Loader2 } from "lucide-react";
import type { SpinnerProps } from "../../types";

const SIZE_CLASS: Record<NonNullable<SpinnerProps["size"]>, string> = {
  xs: "size-3",
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
};

/**
 * Work in progress with no known end. Secondary ink, not the accent: a
 * spinner reports, it is not something to act on. Still under reduced motion.
 */
export function Spinner({ size = "md", className = "", ...rest }: SpinnerProps) {
  return (
    <output
      className={`inline-flex shrink-0 text-text-secondary ${className}`}
      aria-label="Loading"
      {...rest}
    >
      <Loader2
        className={`${SIZE_CLASS[size]} animate-spin motion-reduce:animate-none`}
        aria-hidden="true"
      />
    </output>
  );
}
