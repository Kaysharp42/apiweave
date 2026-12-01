import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import type { PanelProps } from "../../types";

/**
 * Panel — a panel shell with header, body, footer and collapse support: a
 * lit plate at 14px radius, or, `docked`, flush against the edge it sits on
 * (the caller draws the hairline on that edge).
 *
 * `header` replaces the whole title row — the caller composes the icons,
 * tabs, actions and collapse control — for panes whose header is not a title.
 *
 * Used by: VariablesPanel, WorkflowSettingsPanel, DynamicFunctionsHelper,
 * right workspace panel, and all panel-based layouts.
 *
 * @param title — panel title
 * @param icon — optional icon component for the header
 * @param collapsible — show collapse/expand toggle
 * @param defaultExpanded — initial expanded state
 * @param headerActions — optional actions rendered in the header
 * @param header — replaces the whole title row when given
 * @param children — panel body content
 * @param footer — optional footer content
 * @param docked — square and unlit, for a panel docked into the shell
 * @param className — extra classes on the outer wrapper
 */
export function Panel({
  title,
  icon: Icon,
  collapsible = false,
  defaultExpanded = true,
  headerActions,
  header,
  children,
  footer,
  docked = false,
  className = "",
}: PanelProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  const hasTitleRow =
    header !== undefined ||
    title !== undefined ||
    headerActions !== undefined ||
    collapsible;

  return (
    <div
      className={[
        "flex h-full flex-col bg-surface-raised",
        docked ? "" : "rounded-(--aw-radius-xl) shadow-lit",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {hasTitleRow && (
        <div className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
          {header !== undefined ? (
            header
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2">
                {Icon && (
                  <Icon className="h-4 w-4 shrink-0 text-text-secondary" />
                )}
                {title !== undefined && (
                  <h3 className="truncate text-heading font-semibold text-text-primary">
                    {title}
                  </h3>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {headerActions}

                {collapsible && (
                  <IconButton
                    size="xs"
                    aria-expanded={isExpanded}
                    aria-label={
                      isExpanded ? "Collapse panel" : "Expand panel"
                    }
                    onClick={() => setIsExpanded(!isExpanded)}
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-chrome-normal ease-chrome motion-reduce:transition-none ${isExpanded ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </IconButton>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {isExpanded && <div className="min-h-0 flex-1 overflow-hidden">{children}</div>}

      {footer !== undefined && isExpanded && (
        <div className="shrink-0 border-t border-border px-4 py-2.5 text-xs text-text-secondary">
          {footer}
        </div>
      )}
    </div>
  );
}
