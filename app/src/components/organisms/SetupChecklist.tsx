import { useLocation, useNavigate } from "react-router";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useSetupStatuses } from "../../hooks/useSetupStatuses";
import type { SettingsReturn } from "../../types/SettingsReturn";
import { GIT_SYNC_INTENT_TEXT } from "../../utils/gitSync";
import { isWebInterface } from "../../utils/isWebInterface";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";

const STEPS = [
  {
    section: "appearance",
    title: "Choose a theme",
    description: "Follow your system or pick a theme for the app.",
    destination: "Appearance",
    desktopOnly: false,
  },
  {
    section: "mcp-server",
    title: "Connect an agent",
    description: "Let an agent read, edit and run your workflows through MCP.",
    destination: "MCP server",
    desktopOnly: true,
  },
  {
    section: "git-accounts",
    title: "Sign in to GitHub or GitLab",
    description: "Use a GitHub or GitLab account to create repositories.",
    destination: "Git accounts",
    desktopOnly: true,
  },
  {
    section: "version-history",
    title: "Sync this workspace",
    description: "Track changes locally or connect a remote repository.",
    destination: "Version history",
    desktopOnly: true,
  },
] as const;

interface SetupChecklistProps {
  /** The level of each step's heading: one under whatever heads the list. */
  readonly headingLevel?: 2 | 3;
}

/**
 * The optional setup steps, each with where it stands and the settings page
 * that does it. Only reads: nothing changes until the user acts on that page.
 */
export function SetupChecklist({ headingLevel = 2 }: SetupChecklistProps) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { currentOrg, currentWorkspace } = useWorkspace();
  const statuses = useSetupStatuses();
  useReturnFocus();

  const openSection = (section: string, focusId: string) => {
    if (currentWorkspace === null) return;
    const returnTo: SettingsReturn = { label: "Back to setup", path: pathname, focusId };
    navigate(`/${currentOrg?.slug ?? "personal"}/${currentWorkspace.slug}/settings/${section}`, { state: { returnTo } });
  };

  return (
    <Card flush className="@container">
      <ol className="divide-y divide-border px-4 @lg:px-6">
        {STEPS.filter((step) => !(step.desktopOnly && isWebInterface())).map((step, index) => {
          const status = statuses[step.section];
          const focusId = `setup-${step.section}`;
          const titleId = `${focusId}-title`;
          const statusId = `${focusId}-status`;
          const Icon = status?.icon;
          return (
            <li
              key={step.section}
              className="grid grid-cols-[2rem_1fr] items-center gap-x-3 gap-y-2 py-4 @lg:grid-cols-[2rem_1fr_auto]"
            >
              <span aria-hidden="true" className="font-mono text-xs tabular-nums text-text-secondary">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0">
                <Heading id={titleId} className="text-heading font-semibold text-text-primary">
                  {step.title}
                </Heading>
                <p className="text-body text-text-secondary">{step.description}</p>
                {/* The line keeps its height while the status is read, so the rows do not jump. */}
                <p id={statusId} className="mt-1 flex min-h-4 items-start gap-1.5 text-xs text-text-secondary">
                  {status && Icon && (
                    <>
                      <Icon aria-hidden="true" className={`mt-px h-3.5 w-3.5 shrink-0 ${GIT_SYNC_INTENT_TEXT[status.intent]}`} />
                      <span className="min-w-0 wrap-anywhere">{status.text}</span>
                    </>
                  )}
                </p>
              </div>
              <Button
                id={focusId}
                variant="secondary"
                aria-describedby={`${titleId} ${statusId}`}
                className="col-start-2 justify-self-start @lg:col-start-3 @lg:justify-self-end"
                onClick={() => openSection(step.section, focusId)}
              >
                {step.destination}
              </Button>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
