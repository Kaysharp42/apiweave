import { useEffect, useRef, type ReactNode } from "react";
import { FolderKanban, GitBranch, Key, Globe, type LucideIcon } from "lucide-react";
import { useLocation, useParams } from "react-router";
import type { UpdateStatus } from "@shared/types/UpdateStatus";
import type { SettingsContentProps } from "../../../types";
import { useWorkspace } from "../../../contexts/WorkspaceContext";
import { useUpdateStatus } from "../../../contexts/UpdateStatusContext";
import { APP_SETTINGS_SECTIONS } from "../../../constants/appSettingsSections";

const settingItemClass = [
  "group flex w-full items-center gap-3 rounded-(--aw-radius-md) px-3 py-2 text-left",
  "transition-[background,box-shadow,color] duration-chrome-fast ease-chrome",
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2",
  "cursor-pointer",
].join(" ");

/** What the Updates row says it can do for you right now. */
function updateDescription(
  pending: boolean,
  status: UpdateStatus | null,
): string {
  if (!pending) return "Check for and install new versions";
  if (status?.state === "downloaded") {
    return `v${status.latestVersion} is ready — restart to install`;
  }
  return `v${status?.latestVersion} is available`;
}

interface SettingItemProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: ReactNode;
  readonly onClick: () => void;
  /** A marker at the far end — the update panel's "something is waiting" dot. */
  readonly marker?: boolean;
  /** The page this row opens is the one showing: lit plate and accent icon. */
  readonly current?: boolean;
}

/** One row of the settings list: icon, title, and a line saying what it is for. */
function SettingItem({
  icon: Icon,
  title,
  description,
  onClick,
  marker = false,
  current = false,
}: SettingItemProps) {
  const ref = useRef<HTMLButtonElement>(null);
  // The list is taller than the sidebar: a page opened from elsewhere (About in
  // the footer, a tutorial step) must not leave its lit row scrolled out of view.
  useEffect(() => {
    // jsdom has no scrollIntoView; the optional call keeps tests off the floor.
    if (current) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  return (
    <li>
      <button
        ref={ref}
        type="button"
        className={[
          settingItemClass,
          current
            ? "bg-surface-raised text-text-primary shadow-lit"
            : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
        ].join(" ")}
        onClick={onClick}
        aria-current={current ? "page" : undefined}
      >
        <Icon
          className={[
            "h-4 w-4 shrink-0",
            current
              ? "text-primary"
              : "text-text-muted group-hover:text-text-secondary",
          ].join(" ")}
          aria-hidden="true"
        />
        <div className="min-w-0 text-left">
          <div className="font-medium text-body">{title}</div>
          <div className="text-xs text-text-secondary">{description}</div>
        </div>
        {marker && (
          <span
            className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
            aria-hidden="true"
          />
        )}
      </button>
    </li>
  );
}

/**
 * Renders the settings section of the sidebar.
 * Shows workspace-scoped settings (Projects, Environments, Secrets, Version history).
 *
 * The row for the page on screen wears the same lit plate as the global nav's
 * active item, and is the only one with `aria-current="page"`.
 */
export function SettingsContent({
  onNavigate,
  onSwitchNav,
}: SettingsContentProps) {
  const { currentOrg, currentWorkspace } = useWorkspace();
  const params = useParams<{ orgSlug?: string; workspaceSlug?: string }>();
  const { pathname } = useLocation();
  const { pending: updatePending, status: updateStatus } = useUpdateStatus();

  const orgSlug = currentOrg?.slug ?? params.orgSlug ?? "personal";
  const workspaceSlug =
    currentWorkspace?.slug ?? params.workspaceSlug ?? "personal";
  const wsBase = `/${orgSlug}/${workspaceSlug}`;
  // The settings page on screen, by its last segment: the URL's own workspace
  // may run ahead of the context's while a switch settles, and a row must not
  // go dark for it.
  const currentSection = /\/settings\/([^/]+)\/*$/.exec(pathname)?.[1];

  return (
    <div className="h-full overflow-auto bg-surface">
      {/* Workspace-scoped settings */}
      <div className="px-3 pt-3 pb-1">
        <span className="text-2xs font-semibold text-text-secondary">
          Workspace
        </span>
      </div>
      <ul className="w-full px-2 space-y-1">
        <SettingItem
          icon={FolderKanban}
          title="Projects"
          description="Organize workflows into projects"
          onClick={() => {
            onSwitchNav("projects");
            onNavigate(`${wsBase}/workflows`);
          }}
        />
        <SettingItem
          icon={Globe}
          title="Environments"
          description="Manage scoped environments"
          current={currentSection === "environments"}
          onClick={() => onNavigate(`${wsBase}/settings/environments`)}
        />
        <SettingItem
          icon={Key}
          title="Secrets"
          description="Manage encrypted secrets"
          current={currentSection === "secrets"}
          onClick={() => onNavigate(`${wsBase}/settings/secrets`)}
        />
        <SettingItem
          icon={GitBranch}
          title="Version history (git)"
          description="Keep this workspace's history in git"
          current={currentSection === "version-history"}
          onClick={() => onNavigate(`${wsBase}/settings/version-history`)}
        />
      </ul>

      {/* App-scoped settings */}
      <div className="px-3 pt-4 pb-1">
        <span className="text-2xs font-semibold text-text-secondary">App</span>
      </div>
      {/* Straight off the page table, so a row's label and the page header it
          opens can't drift — only Updates says anything the table doesn't. */}
      <ul className="w-full px-2 space-y-1">
        {Object.entries(APP_SETTINGS_SECTIONS).map(([slug, section]) => (
          <SettingItem
            key={slug}
            icon={section.icon}
            title={section.title}
            description={
              slug === "updates"
                ? updateDescription(updatePending, updateStatus)
                : section.subtitle
            }
            current={currentSection === slug}
            onClick={() => onNavigate(`${wsBase}/settings/${slug}`)}
            marker={slug === "updates" && updatePending}
          />
        ))}
      </ul>
    </div>
  );
}
