import { useNavigate, useLocation, useParams } from "react-router";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Home,
  LayoutGrid,
  Settings,
} from "lucide-react";
import { Tooltip } from "../atoms/Tooltip";
import { useNavigationSelection } from "../../hooks/useNavigationControls";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { SidebarNavItems } from "../../constants/SidebarNav";
import { useUpdateStatus } from "../../contexts/UpdateStatusContext";
import type { NavSection } from "../../types/NavSection";
import type { SidebarNavProps } from "../../types";
import { isSettingsRoute } from "../../utils/isSettingsRoute";
import { isTutorialRoute } from "../../utils/isTutorialRoute";

const navItems = [
  {
    id: SidebarNavItems.workflows!.value,
    label: SidebarNavItems.workflows!.displayValue,
    icon: Home,
  },
  {
    id: SidebarNavItems.projects!.value,
    label: SidebarNavItems.projects!.displayValue,
    icon: LayoutGrid,
  },
  // "Agents", never the name of any one vendor's CLI: this launches whatever the
  // user has installed, under their own credentials, and the roster is where the
  // individual tools are named.
  {
    id: "agents",
    label: "Agents",
    icon: Bot,
  },
  {
    id: SidebarNavItems.settings!.value,
    label: SidebarNavItems.settings!.displayValue,
    icon: Settings,
  },
] as const;

/**
 * The sidebar's global navigation: one full-width row per section, or an icon
 * rail when the sidebar is collapsed.
 *
 * The active row is a lit plate with an accent icon (DESIGN.md §4–§5); the
 * others are secondary ink that steps up under the pointer. Rail rows keep
 * their accessible name and gain a right-hand tooltip, so nothing is hidden
 * from a screen reader or a hovering pointer.
 */
export function SidebarNav({
  collapsed,
  onToggleCollapsed,
  onRevealSection,
  toggleLabel,
}: SidebarNavProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgSlug, workspaceSlug } = useParams<{
    orgSlug?: string;
    workspaceSlug?: string;
  }>();
  const { navigationSelectedValue, setNavState } = useNavigationSelection();
  const { currentOrg, currentWorkspace } = useWorkspace();
  const isOnSettingsRoute = isSettingsRoute(location.pathname);
  const isOnTutorialRoute = isTutorialRoute(location.pathname);
  const resolvedOrgSlug = currentOrg?.slug ?? orgSlug ?? "personal";
  const resolvedWorkspaceSlug =
    currentWorkspace?.slug ?? workspaceSlug ?? "personal";
  const settingsPath = `/${resolvedOrgSlug}/${resolvedWorkspaceSlug}/settings/environments`;
  // A page route (settings, project, tutorial) covers the persistent canvas, so
  // any nav section has to navigate back to the shell's own path to reveal it
  // again — not only Settings.
  const shellPath = `/${resolvedOrgSlug}/${resolvedWorkspaceSlug}/workflows`;
  const isOnPageRoute = isOnSettingsRoute || isOnTutorialRoute;
  // Settings > Updates is the only place the update flow lives, so without a
  // marker here nobody on the platforms that can't self-install would ever
  // learn a release exists.
  const { pending: updatePending } = useUpdateStatus();

  const toggleAccessibleLabel = collapsed
    ? (toggleLabel ?? "Expand Navigation")
    : "Collapse Navigation";

  return (
    <nav aria-label="Main navigation" className="px-2 pt-1">
      <div className="space-y-0.5">
        {navItems.map(({ id, label, icon: Icon }) => {
          const isSelected = navigationSelectedValue === id;
          const showUpdateDot = id === "settings" && updatePending;
          const accessibleLabel = showUpdateDot
            ? `${label} (update available)`
            : label;

          const row = (
            <button
              type="button"
              className={[
                "group relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-body font-medium",
                "overflow-hidden transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
                "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-0",
                collapsed ? "justify-center px-0" : "justify-start",
                isSelected
                  ? "bg-surface-raised text-text-primary shadow-lit dark:bg-surface-dark-raised dark:text-text-primary-dark"
                  : "text-text-secondary hover:bg-surface-hover hover:text-text-primary dark:text-text-secondary-dark dark:hover:text-text-primary-dark",
              ].join(" ")}
              onClick={() => {
                setNavState(id as NavSection);
                if (id === "settings") {
                  if (!isOnSettingsRoute) navigate(settingsPath);
                } else if (isOnPageRoute) {
                  navigate(shellPath);
                }
                // In the rail the section's own panel (the workflow or project
                // list, the agents roster) is the sidebar itself, so choosing a
                // section reveals it as the temporary overlay. That is not the
                // user's collapse preference: only the explicit control (or
                // Ctrl+B) changes it, so clicking Projects never costs a user
                // the rail they chose. Settings is the exception: it is a page
                // in the main column, and covering it with the sidebar would
                // hide the thing it opened.
                if (collapsed && id !== "settings") onRevealSection();
              }}
              aria-current={isSelected ? "page" : undefined}
              aria-label={accessibleLabel}
            >
              <Icon
                className={[
                  "h-4 w-4 shrink-0",
                  isSelected
                    ? "text-primary dark:text-primary-light"
                    : "text-text-muted group-hover:text-text-secondary dark:text-text-muted-dark dark:group-hover:text-text-secondary-dark",
                ].join(" ")}
                aria-hidden="true"
              />
              {!collapsed && <span className="truncate">{label}</span>}
              {showUpdateDot && (
                <span
                  className={[
                    "h-1.5 w-1.5 rounded-full bg-primary dark:bg-primary-light",
                    collapsed ? "absolute right-1 top-1" : "ml-auto",
                  ].join(" ")}
                  aria-hidden="true"
                />
              )}
            </button>
          );

          // One element in both widths: swapping the wrapper's type would
          // remount the row, and with it the focus the overlay returns to.
          return (
            <Tooltip
              key={id}
              content={accessibleLabel}
              placement="right"
              delay={0}
              disabled={!collapsed}
            >
              {row}
            </Tooltip>
          );
        })}
      </div>

      {/* The collapse control lives below the items rather than in the brand
          row: on macOS the window's traffic lights occupy that row in the rail,
          so the toggle would have nowhere to sit there. */}
      <div className="mt-1 border-t border-border pt-1 dark:border-border-dark">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={toggleAccessibleLabel}
          aria-expanded={!collapsed}
          title={toggleAccessibleLabel}
          className={[
            "flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-xs font-medium",
            "text-text-secondary transition-colors duration-chrome-fast ease-chrome",
            "hover:bg-surface-hover hover:text-text-primary dark:text-text-secondary-dark dark:hover:text-text-primary-dark",
            "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-0",
            collapsed ? "justify-center px-0" : "justify-start",
          ].join(" ")}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          ) : (
            <>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </nav>
  );
}
