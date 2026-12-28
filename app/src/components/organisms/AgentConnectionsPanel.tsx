import { useEffect, useState } from "react";
import { Plug, RefreshCw } from "lucide-react";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { ListRow } from "../molecules/ListRow";
import { Notice } from "../molecules/Notice";
import { RowList } from "../molecules/RowList";
import { mcp } from "../../utils/apiweaveClient";
import type {
  AgentMcpConnection,
  AgentMcpConnections,
  AgentMcpConnectionState,
} from "@shared/types";
import { appName } from "@shared/utils/appName";

const STATE_LABEL: Record<AgentMcpConnectionState, string> = {
  connected: "Connected",
  outdated: "Old entry",
  "not-connected": "Not connected",
  "not-installed": "Not found",
};

const STATE_VARIANT: Record<
  AgentMcpConnectionState,
  "success" | "warning" | "secondary"
> = {
  connected: "success",
  outdated: "warning",
  "not-connected": "secondary",
  "not-installed": "secondary",
};

function needsConnecting(client: AgentMcpConnection): boolean {
  return client.state === "not-connected" || client.state === "outdated";
}

/**
 * Settings → MCP server → Connect your agents. Writes the stdio launcher into
 * each MCP client's own user config, and only when the user clicks: these are
 * other applications' files, so nothing is written on its own.
 */
export function AgentConnectionsPanel() {
  const [connections, setConnections] = useState<AgentMcpConnections | null>(
    null,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = (): void => {
    void mcp
      .listAgentConnections()
      .then((next) => {
        setConnections(next);
        setError(null);
      })
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      );
  };
  useEffect(refresh, []);

  const run = (
    clientId: string,
    action: (id: string) => Promise<AgentMcpConnections>,
  ): Promise<void> => {
    setBusyId(clientId);
    setError(null);
    return action(clientId)
      .then(setConnections)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setBusyId(null));
  };

  const connectAll = async (): Promise<void> => {
    for (const client of connections?.clients.filter(needsConnecting) ?? []) {
      await run(client.clientId, mcp.connectAgent);
    }
  };

  const pending = connections?.clients.filter(needsConnecting) ?? [];
  const canConnect = connections !== null && connections.nodePath !== null;

  return (
    <div aria-busy={connections === null && error === null ? true : undefined}>
      <Card
        title="Connect your agents"
        description={
          <>
            Adds {appName()} to each agent&apos;s own user settings, so it connects
            even when {appName()} is closed. Only the{" "}
            <code className="font-mono">apiweave</code> entry is changed, and
            only when you click. Restart the agent afterwards.
          </>
        }
        headerActions={
          <>
            {pending.length > 1 && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Plug className="h-3.5 w-3.5" aria-hidden="true" />}
                disabled={!canConnect || busyId !== null}
                onClick={() => void connectAll()}
              >
                Connect all
              </Button>
            )}
            <IconButton
              tooltip="Check again"
              size="xs"
              variant="ghost"
              onClick={refresh}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </IconButton>
          </>
        }
        flush
      >
        {error !== null && (
          <div className="px-4 pt-1 pb-3">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        {connections === null ? (
          error === null ? (
            <div className="flex items-center gap-2 px-4 py-3 text-xs text-text-secondary">
              <Spinner size="sm" />
              Checking your agents&apos; MCP settings…
            </div>
          ) : null
        ) : (
          <>
            {connections.nodeProblem !== null && (
              <div className="px-4 pt-1 pb-3">
                <Notice tone="warning">{connections.nodeProblem}</Notice>
              </div>
            )}
            <RowList ariaLabel="MCP clients">
              {connections.clients.map((client) => (
                <ListRow
                  key={client.clientId}
                  title={client.name}
                  badges={
                    <Badge size="xs" variant={STATE_VARIANT[client.state]}>
                      {STATE_LABEL[client.state]}
                    </Badge>
                  }
                  meta={
                    <>
                      <span className="font-mono" title={client.configPath}>
                        {client.configPath}
                      </span>
                      {client.detail !== null && (
                        <span title={client.detail}> · {client.detail}</span>
                      )}
                    </>
                  }
                  actions={
                    client.state === "connected" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() =>
                          void run(client.clientId, mcp.disconnectAgent)
                        }
                      >
                        Disconnect
                      </Button>
                    ) : client.state === "not-installed" ? undefined : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canConnect || busyId !== null}
                        onClick={() =>
                          void run(client.clientId, mcp.connectAgent)
                        }
                      >
                        {client.state === "outdated" ? "Replace" : "Connect"}
                      </Button>
                    )
                  }
                />
              ))}
            </RowList>
          </>
        )}
      </Card>
    </div>
  );
}
