import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { GitSyncKindIcon } from "../molecules/GitSyncKindIcon";
import { GitSyncDialogs } from "../organisms/GitSyncDialogs";
import { GitSyncStatusCard } from "../organisms/GitSyncStatusCard";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useGitSyncActions } from "../../hooks/useGitSyncActions";
import { describeGitSync } from "../../utils/gitSync";
import type {
  GitSyncControlProps,
  GitSyncIntent,
  TrackedGitSyncControlProps,
} from "../../types";

/** The dot is the only saturated thing on the control; it carries the state. */
const INTENT_DOT: Readonly<Record<GitSyncIntent, string>> = {
  muted: "bg-text-muted dark:bg-text-muted-dark",
  success: "bg-status-success dark:bg-(--aw-status-success)",
  info: "bg-status-info dark:bg-(--aw-status-info)",
  warning: "bg-status-warning dark:bg-(--aw-status-warning)",
  error: "bg-status-error dark:bg-(--aw-status-error)",
};

function TrackedGitSyncControl({
  status,
  apply,
  settingsPath,
  compact = false,
}: TrackedGitSyncControlProps) {
  const actions = useGitSyncActions(status, apply);
  const view = describeGitSync(status);
  const accessibleLabel = `Version history: ${view.label}`;
  const icon = (
    <>
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${INTENT_DOT[view.intent]}`}
      />
      <GitSyncKindIcon indicator={view} />
    </>
  );

  return (
    <>
      <Popover className="relative">
        {({ close }) => (
          <>
            {compact ? (
              <PopoverButton
                as={IconButton}
                size="md"
                variant="secondary"
                tooltip={accessibleLabel}
                className="gap-1"
              >
                {icon}
              </PopoverButton>
            ) : (
              <PopoverButton
                as={Button}
                variant="secondary"
                intent="muted"
                size="md"
                aria-label={accessibleLabel}
                icon={icon}
              >
                <span className="hidden sm:inline">{view.label}</span>
              </PopoverButton>
            )}
            <PopoverPanel
              anchor={{ to: "top start", gap: 6, padding: 8 }}
              className="z-50 w-80 p-3 focus:outline-hidden rounded-(--aw-radius-lg) bg-surface-float shadow-float"
            >
              <GitSyncStatusCard
                status={status}
                actions={actions}
                settingsPath={settingsPath}
                onNavigate={close}
              />
            </PopoverPanel>
          </>
        )}
      </Popover>
      <GitSyncDialogs status={status} actions={actions} />
    </>
  );
}

/**
 * The sidebar footer's sync status: one icon and word for where the current
 * workspace's history stands, and a popover that explains it and offers what
 * to do. Absent for a workspace that is not tracked — there is nothing to
 * report — and when there is no bridge to ask (the browser build). `feed` is
 * the current workspace's, which the footer reads once for every control in it.
 *
 * `compact` keeps the trigger in the rail: the same popover behind a 32px icon
 * button with the full label as its tooltip.
 */
export function GitSyncControl({ feed, compact }: GitSyncControlProps) {
  const { currentOrg, currentWorkspace } = useWorkspace();
  const { status, apply } = feed;
  if (status === null || !status.tracked || currentWorkspace === null) return null;

  return (
    <div>
      {/* Keyed by workspace: what one workspace's actions were doing (busy, a failure) is not the next one's. */}
      <TrackedGitSyncControl
        key={status.workspaceId}
        status={status}
        apply={apply}
        compact={compact ?? false}
        settingsPath={`/${currentOrg?.slug ?? "personal"}/${currentWorkspace.slug}/settings/version-history`}
      />
    </div>
  );
}
