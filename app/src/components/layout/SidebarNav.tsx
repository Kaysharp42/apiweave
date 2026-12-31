import { useNavigate, useLocation, useParams } from "react-router";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  House,
  LayoutGrid,
  Pin,
  Settings,
  Workflow,
  type LucideIcon,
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
import { isHomeRoute } from "../../utils/isHomeRoute";
import { useWorkspaceTabs } from "../../hooks/useWorkspaceTabs";
import { offers } from "../../utils/offers";

const navItems = [
  {
    id: SidebarNavItems.home!.value,
    label: SidebarNavItems.home!.displayValue,
    icon: House,
  },
  {
    id: SidebarNavItems.workflows!.value,
    label: SidebarNavItems.workflows!.displayValue,
    icon: Workflow,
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
].filter((item) => item.id !== "agents" || offers("agents"));

/**
 * What choosing a section does: select it, go where it lives, and in the rail
 * reveal its panel.
 */
function useSectionSelect(
  collapsed: boolean,
  onRevealSection: () => void,
): (id: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgSlug, workspaceSlug } = useParams<{
    orgSlug?: string;
    workspaceSlug?: string;
  }>();
  const { setNavState } = useNavigationSelection();
  const { currentOrg, currentWorkspace } = useWorkspace();
  const { activeTab } = useWorkspaceTabs();
  const isOnSettingsRoute = isSettingsRoute(location.pathname);
  const isOnHomeRoute = isHomeRoute(location.pathname);
  const resolvedOrgSlug = currentOrg?.slug ?? orgSlug ?? "personal";
  const resolvedWorkspaceSlug =
    currentWorkspace?.slug ?? workspaceSlug ?? "personal";
  const settingsPath = `/${resolvedOrgSlug}/${resolvedWorkspaceSlug}/settings/environments`;
  const homePath = `/${resolvedOrgSlug}/${resolvedWorkspaceSlug}/home`;
  // A page route (home, settings, project, tutorial) covers the persistent
  // canvas, so any nav section has to navigate back to the shell's own path to
  // reveal it again — not only Settings.
  const shellPath = `/${resolvedOrgSlug}/${resolvedWorkspaceSlug}/workflows`;
  const isOnPageRoute =
    isOnSettingsRoute || isOnHomeRoute || isTutorialRoute(location.pathname);

  return (id) => {
    setNavState(id as NavSection);
    if (id === "settings") {
      if (!isOnSettingsRoute) navigate(settingsPath);
    } else if (id === "home") {
      if (!isOnHomeRoute) navigate(homePath);
    } else if (isOnPageRoute) {
      // The canvas section panels have nothing to stand over without a tab open,
      // so with none the section only switches the sidebar panel: Home stays put
      // and another page gives way to Home, which keeps the section just chosen.
      if (activeTab) {
        navigate(shellPath);
      } else if (!isOnHomeRoute) {
        navigate(homePath, { state: { section: id } });
      }
    }
    // In the rail the section's own panel (the workflow or project
    // list, the agents roster) is the sidebar itself, so choosing a
    // section reveals it as the temporary overlay. That is not the
    // user's collapse preference: only the explicit control (or
    // Ctrl+B) changes it, so clicking Projects never costs a user
    // the rail they chose. Home and Settings are the exceptions: each
    // is a page in the main column, and covering it with the sidebar
    // would hide the thing it opened.
    if (collapsed && id !== "settings" && id !== "home") onRevealSection();
  };
}

function NavRow(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly collapsed: boolean;
  readonly isSelected: boolean;
  readonly showUpdateDot: boolean;
  readonly onSelect: () => void;
}) {
  const { label, icon: Icon, collapsed, isSelected, showUpdateDot } = props;
  const accessibleLabel = showUpdateDot ? `${label} (update available)` : label;
  const row = (
    <button
      type="button"
      className={[
        "group relative flex h-9 w-full items-center gap-2.5 rounded-(--aw-radius-md) px-2.5 text-body font-medium",
        "overflow-hidden transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
        "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-0",
        collapsed ? "justify-center px-0" : "justify-start",
        isSelected
          ? "bg-surface-raised text-text-primary shadow-lit"
          : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
      ].join(" ")}
      onClick={props.onSelect}
      aria-current={isSelected ? "page" : undefined}
      aria-label={accessibleLabel}
    >
      <Icon
        className={[
          "h-4 w-4 shrink-0",
          isSelected
            ? "text-primary"
            : "text-text-muted group-hover:text-text-secondary",
        ].join(" ")}
        aria-hidden="true"
      />
      {!collapsed && <span className="truncate">{label}</span>}
      {showUpdateDot && (
        <span
          className={[
            "h-1.5 w-1.5 rounded-full bg-primary",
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
      content={accessibleLabel}
      placement="right"
      delay={0}
      disabled={!collapsed}
    >
      {row}
    </Tooltip>
  );
}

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
  peeking = false,
}: SidebarNavProps) {
  const { navigationSelectedValue } = useNavigationSelection();
  const selectSection = useSectionSelect(collapsed, onRevealSection);
  // Settings > Updates is the only place the update flow lives, so without a
  // marker here nobody on the platforms that can't self-install would ever
  // learn a release exists.
  const { pending: updatePending } = useUpdateStatus();

  const expandedToggle = peeking
    ? { name: "Keep open", text: "Keep open", icon: Pin }
    : { name: "Collapse navigation", text: "Collapse", icon: ChevronLeft };
  const ToggleIcon = collapsed ? ChevronRight : expandedToggle.icon;
  const toggleAccessibleLabel = collapsed
    ? (toggleLabel ?? "Expand navigation")
    : expandedToggle.name;

  return (
    <nav aria-label="Main navigation" className="px-2 pt-1">
      <div className="space-y-0.5">
        {navItems.map(({ id, label, icon }) => (
          <NavRow
            key={id}
            label={label}
            icon={icon}
            collapsed={collapsed}
            isSelected={navigationSelectedValue === id}
            showUpdateDot={id === "settings" && updatePending}
            onSelect={() => selectSection(id)}
          />
        ))}
      </div>

      {/* The collapse control lives below the items rather than in the brand
          row: on macOS the window's traffic lights occupy that row in the rail,
          so the toggle would have nowhere to sit there. */}
      <div className="mt-1 border-t border-border pt-1">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={toggleAccessibleLabel}
          aria-expanded={!collapsed}
          title={toggleAccessibleLabel}
          className={[
            "flex h-8 w-full items-center gap-2.5 rounded-(--aw-radius-md) px-2.5 text-xs font-medium",
            "text-text-secondary transition-colors duration-chrome-fast ease-chrome",
            "hover:bg-surface-hover hover:text-text-primary",
            "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-0",
            collapsed ? "justify-center px-0" : "justify-start",
          ].join(" ")}
        >
          <ToggleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && (
            <span className="truncate">{expandedToggle.text}</span>
          )}
        </button>
      </div>
    </nav>
  );
}
