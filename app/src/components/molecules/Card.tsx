import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import type { CardProps } from "../../types";

/**
 * Card — a lit plate on the page (DESIGN.md §5): panel fill, a lit edge
 * instead of a border, 10px radius, a 15px heading. Collapsing rotates the
 * chevron and unmounts the body.
 *
 * Used by: NodeModal config sections, settings panels,
 * and any grouped content that needs a visual container.
 *
 * @param title — optional card title
 * @param icon — optional icon component for the header
 * @param headerActions — optional actions rendered in the header
 * @param collapsible — show collapse/expand toggle
 * @param defaultExpanded — initial expanded state
 * @param children — card body content
 * @param className — extra classes on the outer wrapper
 */
export function Card({
  title,
  icon: Icon,
  headerActions,
  collapsible = false,
  defaultExpanded = true,
  children,
  className = "",
}: CardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  const hasHeader = title || headerActions || collapsible;

  return (
    <div
      className={`rounded-(--aw-radius-lg) bg-surface-raised shadow-lit ${className}`}
    >
      {hasHeader && (
        <div className="flex min-h-11 items-center justify-between gap-3 px-4 pt-3 pb-1">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && (
              <Icon className="h-4 w-4 shrink-0 text-text-secondary" />
            )}
            {title && (
              <h4 className="truncate text-heading font-semibold text-text-primary">
                {title}
              </h4>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}

            {collapsible && (
              <IconButton
                size="xs"
                aria-expanded={isExpanded}
                aria-label={isExpanded ? "Collapse section" : "Expand section"}
                onClick={() => setIsExpanded(!isExpanded)}
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-chrome-normal ease-chrome motion-reduce:transition-none ${isExpanded ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </IconButton>
            )}
          </div>
        </div>
      )}

      {isExpanded && (
        <div className={hasHeader ? "px-4 pt-2 pb-4" : "p-4"}>{children}</div>
      )}
    </div>
  );
}
