import type { AgentMcpConnections } from "./AgentMcpConnections"
import type { AgentRunApproval } from "./AgentRunApproval"
import type { McpStatus } from "./McpStatus"

/** The `window.__APIWEAVE_MCP__` contract: Settings > MCP server. Off the router, so no MCP client can change its own access. */
export interface McpBridge {
  readonly getStatus: () => Promise<McpStatus>
  readonly enable: () => Promise<McpStatus>
  readonly disable: () => Promise<McpStatus>
  readonly regenerateToken: () => Promise<McpStatus>
  readonly listAgentApprovals: () => Promise<readonly AgentRunApproval[]>
  readonly revokeAgentApproval: (approvalId: string) => Promise<boolean>
  readonly setAutoApproveAgentRuns: (enabled: boolean) => Promise<McpStatus>
  /** Connect your agents: writes other applications' config files, so privileged. */
  readonly listAgentConnections: () => Promise<AgentMcpConnections>
  readonly connectAgent: (clientId: string) => Promise<AgentMcpConnections>
  readonly disconnectAgent: (clientId: string) => Promise<AgentMcpConnections>
}
