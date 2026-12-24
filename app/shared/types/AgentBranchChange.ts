/**
 * An agent opened another branch of a workspace over MCP. `created` when it is
 * a new one with the same records as the one left, so nothing was imported. When `merged`, it merged `previousBranch` into main, and
 * `branch`, main, is open.
 */
export interface AgentBranchChange {
  readonly workspaceId: string
  /** The agent's own name for itself, e.g. `claude-code`. */
  readonly agent: string
  readonly branch: string
  readonly previousBranch: string
  readonly created: boolean
  readonly merged: boolean
}
