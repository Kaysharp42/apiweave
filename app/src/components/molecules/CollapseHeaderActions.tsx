import { ChevronDown } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import type { CollapseHeaderActionsProps } from "../../types";

/** The right-hand header cluster of a Card or Panel: actions, then the collapse chevron. */
export function CollapseHeaderActions({
  actions,
  collapsible,
  expanded,
  onToggle,
  noun,
}: CollapseHeaderActionsProps) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {actions}

      {collapsible && (
        <IconButton
          size="xs"
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${noun}` : `Expand ${noun}`}
          onClick={onToggle}
        >
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-chrome-normal ease-chrome motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </IconButton>
      )}
    </div>
  );
}
