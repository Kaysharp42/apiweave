import type { AgentMcpConnections } from "@shared/types"
import type { UserMcpEntry } from "../core/mcp/connect/connector"
import { AgentMcpConnectService } from "../core/mcp/connect/service"
import { getLogger } from "../core/logging/logger"
import { refuseInDevBuild } from "./dev_profile"
import type { PrivilegedCalls } from "../core/host/privileged_calls"

const log = getLogger("mcp")

/** Nothing to offer when the launcher could not be installed. */
const NO_CONNECTIONS: AgentMcpConnections = { clients: [], nodePath: null, nodeProblem: null }

/**
 * Connect your agents: registers the launcher in each MCP client's own user
 * config, only when the user clicks.
 *
 * Off the router like every other `mcp:*` channel — no MCP client may edit
 * another application's files — which is why these are privileged calls
 * rather than published as tools.
 *
 * Returns what `AgentService` asks before giving a launched Codex or OpenCode
 * session its own `apiweave` entry: the kind of the one the user's config has.
 */
export function registerAgentConnectionHandlers(
  calls: Pick<PrivilegedCalls, "handle">,
  launcherPath: string | null,
): (agentKey: string) => UserMcpEntry {
  const service = launcherPath === null ? null : new AgentMcpConnectService({ launcherPath })
  const required = (): AgentMcpConnectService => {
    if (service === null) throw new Error("The MCP launcher could not be installed; see the log.")
    return service
  }
  const connect = (verb: string, run: (service: AgentMcpConnectService, clientId: string) => Promise<AgentMcpConnections>) =>
    (clientId: string) => {
      refuseInDevBuild("change your agents' MCP configuration")
      log.info(`${verb} ${clientId} and the MCP launcher at the user's request`)
      return run(required(), clientId)
    }

  calls.handle("mcp:listAgentConnections", () => service?.list() ?? NO_CONNECTIONS)
  calls.handle("mcp:connectAgent", connect("connecting", (target, clientId) => target.connect(clientId)))
  calls.handle("mcp:disconnectAgent", connect("disconnecting", (target, clientId) => target.disconnect(clientId)))

  return (agentKey) => service?.userEntry(agentKey) ?? null
}
