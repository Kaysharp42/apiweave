import { useEffect, useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { KeyValueList } from "../molecules/KeyValueList";
import { ListRow } from "../molecules/ListRow";
import { Notice } from "../molecules/Notice";
import { RowList } from "../molecules/RowList";
import { SwitchRow } from "../molecules/SwitchRow";
import { TutorialCodeBlock } from "../molecules/TutorialCodeBlock";
import { AgentConnectionsPanel } from "./AgentConnectionsPanel";
import { mcp } from "../../utils/apiweaveClient";
import type { McpClientConfig } from "@shared/types/McpClientConfig";
import type { McpStatus } from "@shared/types/McpStatus";
import type { AgentRunApproval } from "@shared/types/AgentRunApproval";
import { appName } from "@shared/utils/appName";

/** The `mcpServers` snippet that has the agent run the stdio launcher with Node.
 * No token: the launcher reads it from the user-data folder it sits in. */
function launcherConfig(launcherPath: string): string {
  return JSON.stringify(
    { mcpServers: { apiweave: { command: "node", args: [launcherPath] } } },
    null,
    2,
  );
}

/** The `mcpServers` snippet that points a client straight at the loopback HTTP server. */
function httpConfig(url: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        apiweave: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** The bridge's status, remembered approvals and every action on them. */
function useMcpSettings() {
  const [status, setStatus] = useState<McpStatus>({
    running: false,
    config: null,
    launcherPath: null,
    autoApproveAgentRuns: false,
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [approvals, setApprovals] = useState<readonly AgentRunApproval[]>([]);
  const [approvalsLoaded, setApprovalsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    void mcp
      .getStatus()
      .then((next) => {
        setStatus(next);
        setLoadError(null);
      })
      .catch((cause: unknown) => setLoadError(describe(cause)))
      .finally(() => setStatusLoaded(true));
    void mcp
      .listAgentApprovals()
      .then(setApprovals)
      .catch((cause: unknown) => setLoadError(describe(cause)))
      .finally(() => setApprovalsLoaded(true));
  }, []);

  const onRevoke = (approvalId: string): void => {
    setRevokingId(approvalId);
    void mcp
      .revokeAgentApproval(approvalId)
      .then((removed) => {
        if (removed) {
          setApprovals((current) =>
            current.filter((approval) => approval.approvalId !== approvalId),
          );
        }
      })
      .finally(() => setRevokingId(null));
  };

  const onToggle = (next: boolean): void => {
    setBusy(true);
    const request = next ? mcp.enable() : mcp.disable();
    void request.then(setStatus).finally(() => setBusy(false));
  };

  const onToggleAutoApprove = (next: boolean): void => {
    setBusy(true);
    void mcp
      .setAutoApproveAgentRuns(next)
      .then(setStatus)
      .finally(() => setBusy(false));
  };

  const onRegenerate = (): void => {
    setBusy(true);
    void mcp
      .regenerateToken()
      .then(setStatus)
      .finally(() => setBusy(false));
  };

  return {
    status,
    statusLoaded,
    approvals,
    approvalsLoaded,
    loadError,
    setLoadError,
    busy,
    revokingId,
    onRevoke,
    onToggle,
    onToggleAutoApprove,
    onRegenerate,
  };
}

interface ServerDetailsProps {
  readonly config: McpClientConfig;
  readonly busy: boolean;
  readonly onRequestRegenerate: () => void;
}

/** The address and token rows, shown while the server runs. */
function ServerDetails({
  config,
  busy,
  onRequestRegenerate,
}: ServerDetailsProps) {
  const copyAddress = (): void => {
    void navigator.clipboard?.writeText(config.url).catch(() => undefined);
  };

  return (
    <div className="border-t border-border pt-1">
      <KeyValueList
        items={[
          {
            label: "Address",
            value: config.url,
            mono: true,
            action: (
              <IconButton
                tooltip="Copy address"
                size="xs"
                variant="ghost"
                onClick={copyAddress}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            ),
          },
          {
            label: "Token",
            value: "Set · stored in your user data folder",
            action: (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={onRequestRegenerate}
              >
                Regenerate token…
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}

interface LoadingCardProps {
  readonly title: string;
  readonly loaded: boolean;
  readonly loadingLabel: string;
  readonly children: ReactNode;
}

/** A card that shows a spinner row until what it lists has been read. */
function LoadingCard({
  title,
  loaded,
  loadingLabel,
  children,
}: LoadingCardProps) {
  return (
    <div aria-busy={loaded ? undefined : true}>
      <Card title={title} flush>
        {loaded ? (
          children
        ) : (
          <div className="flex items-center gap-2 px-4 py-3 text-xs text-text-secondary">
            <Spinner size="sm" />
            {loadingLabel}
          </div>
        )}
      </Card>
    </div>
  );
}

interface ServerCardProps {
  readonly status: McpStatus;
  readonly statusLoaded: boolean;
  readonly busy: boolean;
  readonly onToggle: (next: boolean) => void;
  readonly onRequestRegenerate: () => void;
}

function ServerCard({
  status,
  statusLoaded,
  busy,
  onToggle,
  onRequestRegenerate,
}: ServerCardProps) {
  const available = mcp.isAvailable();

  return (
    <LoadingCard
      title="Server"
      loaded={statusLoaded}
      loadingLabel="Checking the local MCP server…"
    >
      <SwitchRow
        title="Enable local MCP server"
        description={
          "Lets an MCP client (Claude, Cursor, …) drive your workflows over a " +
          "loopback-only HTTP endpoint. Off until you enable it; your choice " +
          "is remembered across restarts. A per-install token is required on " +
          "every request. Secrets are never exposed."
        }
        checked={status.running}
        onChange={onToggle}
        disabled={busy || !available}
      />

      {!available && (
        <div className="px-4 pt-1 pb-3">
          <Notice tone="warning">
            The MCP server is only available in the desktop app.
          </Notice>
        </div>
      )}

      {status.running && status.config !== null && (
        <ServerDetails
          config={status.config}
          busy={busy}
          onRequestRegenerate={onRequestRegenerate}
        />
      )}
    </LoadingCard>
  );
}

interface ManualSetupCardProps {
  readonly config: McpClientConfig;
  readonly launcherPath: string | null;
}

function ManualSetupCard({ config, launcherPath }: ManualSetupCardProps) {
  return (
    <Card title="Manual setup" collapsible flush>
      <div className="space-y-3 px-4 pt-2 pb-3">
        {launcherPath !== null && (
          <div className="space-y-1.5">
            <TutorialCodeBlock
              example={{
                caption: "Launcher config",
                language: "json",
                code: launcherConfig(launcherPath),
              }}
            />
            <p className="text-xs text-text-secondary">
              Your agent runs this launcher itself, so {appName()} never shows as
              disconnected: when {appName()} is closed, the launcher starts it in
              the tray. The config holds no token. Needs{" "}
              <strong className="font-semibold">Node.js 20 or newer</strong> on
              the PATH the agent runs with.
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <TutorialCodeBlock
            example={{
              caption: "Direct HTTP config",
              language: "json",
              code: httpConfig(config.url, config.token),
            }}
          />
          <p className="text-xs text-text-secondary">
            {launcherPath !== null &&
              "This gives the agent the token itself. Use the launcher where your agent can start a program. "}
            No Node.js needed, but {appName()} must already be running when the
            agent starts, or the agent marks the server as failed until you
            reconnect it.
          </p>
        </div>
      </div>
    </Card>
  );
}

interface ApprovalRowsProps {
  readonly approvals: readonly AgentRunApproval[];
  readonly revokingId: string | null;
  readonly onRevoke: (approvalId: string) => void;
}

function ApprovalRows({ approvals, revokingId, onRevoke }: ApprovalRowsProps) {
  if (approvals.length === 0) {
    return (
      <p className="px-4 pb-3 text-xs text-text-secondary">
        No remembered approvals.
      </p>
    );
  }
  return (
    <RowList ariaLabel="Remembered approvals">
      {approvals.map((approval) => (
        <ListRow
          key={approval.approvalId}
          title={approval.workflowName}
          badges={
            <Badge variant="secondary" size="xs">
              {approval.agent}
            </Badge>
          }
          meta={`Secrets: ${approval.secretNames.join(", ")} · To: ${
            approval.destinations.join(", ") || "(no request URLs found)"
          }`}
          actions={
            <Button
              variant="ghost"
              size="sm"
              disabled={revokingId === approval.approvalId}
              onClick={() => onRevoke(approval.approvalId)}
            >
              Revoke
            </Button>
          }
        />
      ))}
    </RowList>
  );
}

interface AgentRunsCardProps extends ApprovalRowsProps {
  readonly loaded: boolean;
  readonly autoApprove: boolean;
  readonly busy: boolean;
  readonly onToggleAutoApprove: (next: boolean) => void;
}

function AgentRunsCard({
  loaded,
  autoApprove,
  busy,
  onToggleAutoApprove,
  ...approvalRows
}: AgentRunsCardProps) {
  const available = mcp.isAvailable();

  return (
    <LoadingCard
      title="Agent runs"
      loaded={loaded}
      loadingLabel="Reading your remembered approvals…"
    >
      <SwitchRow
        title="Skip secret approval for agent runs"
        description={
          "A run an MCP client starts sends its resolved secrets without asking " +
          "you first. The run is still limited to the destinations it reports " +
          "when it starts. This applies to every client — leave it off unless " +
          "you trust all of them."
        }
        checked={autoApprove}
        onChange={onToggleAutoApprove}
        disabled={busy || !available}
      />

      <div className="border-t border-border px-4 py-3">
        <h3 className="text-body font-semibold text-text-primary">
          Remembered approvals
        </h3>
        <p className="mt-0.5 max-w-[64ch] text-xs text-text-secondary">
          Runs of these workflows answer the secrets question without asking.
          Revoke one to be asked again. An edit to its secrets, destinations or
          scripts asks again on its own.
        </p>
      </div>

      <ApprovalRows {...approvalRows} />
    </LoadingCard>
  );
}

export function McpSetupPanel() {
  const settings = useMcpSettings();
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  const { status, statusLoaded, loadError } = settings;
  const { config, launcherPath } = status;

  return (
    <div className="space-y-4">
      {loadError !== null && (
        <Notice
          tone="error"
          title="Could not read the MCP settings"
          onDismiss={() => settings.setLoadError(null)}
        >
          {loadError}
        </Notice>
      )}

      <ServerCard
        status={status}
        statusLoaded={statusLoaded}
        busy={settings.busy}
        onToggle={settings.onToggle}
        onRequestRegenerate={() => setConfirmingRegenerate(true)}
      />

      {/* Offered only while the server runs, as it always was. */}
      {status.running && config !== null && launcherPath !== null && (
        <AgentConnectionsPanel />
      )}

      {status.running && config !== null && (
        <ManualSetupCard config={config} launcherPath={launcherPath} />
      )}

      <AgentRunsCard
        loaded={statusLoaded && settings.approvalsLoaded}
        autoApprove={status.autoApproveAgentRuns}
        busy={settings.busy}
        approvals={settings.approvals}
        revokingId={settings.revokingId}
        onRevoke={settings.onRevoke}
        onToggleAutoApprove={settings.onToggleAutoApprove}
      />

      <ConfirmDialog
        open={confirmingRegenerate}
        onClose={() => setConfirmingRegenerate(false)}
        onConfirm={() => {
          setConfirmingRegenerate(false);
          settings.onRegenerate();
        }}
        title="Regenerate the MCP token?"
        message={`The current token stops working immediately and open MCP sessions are closed. Agents that run the launcher pick up the new token by themselves. Give it to every other client, and relaunch any other agent you started from ${appName()}.`}
        confirmLabel="Regenerate"
        intent="warning"
      />
    </div>
  );
}
