import { useLayoutEffect, useRef, useState } from "react";
import type { TruncatedTextProps } from "../../types";
import { Tooltip } from "./Tooltip";

/**
 * A line of text that ellipsises when it does not fit and then, only then,
 * reveals the whole of it in a tooltip on hover or focus. Text that fits gets
 * no tooltip, so moving across a table is not a string of bubbles repeating
 * what is already on screen. Inside a button the button is the focus stop; the
 * tooltip follows the pointer there, and the text is in the button's name.
 */
export function TruncatedText({ children, content, className = "" }: TruncatedTextProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => setClipped(element.scrollWidth > element.clientWidth);
    measure();
    // jsdom and older runtimes have no ResizeObserver; the single measurement above stands.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children]);

  return (
    <Tooltip content={content ?? children} disabled={!clipped} className="max-w-md break-words">
      <span ref={ref} className={`truncate ${className}`}>
        {children}
      </span>
    </Tooltip>
  );
}
