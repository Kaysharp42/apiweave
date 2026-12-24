/** An agent that recently changed or ran something on a workspace's open branch, and may go on. */
export interface AgentAtWork {
  /** The agent's own name for itself, e.g. `claude-code`. */
  readonly agent: string
  /** When, as an ISO date. */
  readonly at: string
  /** The workflow it changed or ran; null for anything else. */
  readonly workflowName: string | null
}
