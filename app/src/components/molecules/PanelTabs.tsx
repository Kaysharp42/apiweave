import type { PanelTabsProps } from "../../types";
import { handleTablistKeyDown } from "../../utils/tablistKeyboard";

/**
 * PanelTabs — a tab strip: a recessed well holding the tabs, the active one
 * a raised key with an accent icon (DESIGN.md §5). `textOnly` drops the icon
 * and tightens the padding for a panel too narrow for both. Left/Right,
 * Home/End move between tabs (roving tabindex); the strip scrolls sideways
 * without a bar.
 *
 * Used by: Workspace right panel, NodeModal config panels,
 * and any panel that needs tabbed navigation.
 *
 * @param tabs — array of { key, icon, label }
 * @param activeTab — currently active tab key
 * @param onTabChange — callback with new tab key
 * @param textOnly — labels only, tighter padding: a narrow panel's strip
 * @param ariaLabel — the tab list's accessible name
 */
export function PanelTabs({
  tabs,
  activeTab,
  onTabChange,
  textOnly = false,
  ariaLabel = "Panel tabs",
}: PanelTabsProps) {
  return (
    <div
      className="inline-flex max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden scrollbar-none rounded-(--aw-radius-lg) bg-well p-1 shadow-inset"
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleTablistKeyDown}
    >
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        const Icon = tab.icon;

        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onTabChange(tab.key)}
            className={[
              "flex h-7 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--aw-radius-md) font-semibold text-xs",
              textOnly ? "px-2" : "px-2.5",
              "transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
              "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
              isActive
                ? "bg-key text-text-primary shadow-key"
                : "text-text-secondary hover:bg-glint hover:text-text-primary",
            ].join(" ")}
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
          >
            {!textOnly && Icon && (
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-(--aw-primary)" : ""}`}
                aria-hidden="true"
              />
            )}
            <span className="min-w-0 truncate">{tab.label}</span>
            {tab.badge !== undefined && tab.badge > 0 && (
              <span className="shrink-0 rounded-(--aw-radius-sm) bg-surface-hover px-1 font-mono text-2xs leading-4 text-text-secondary tabular-nums">
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
