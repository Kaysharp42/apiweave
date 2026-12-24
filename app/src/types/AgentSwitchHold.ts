import type { AgentBranchChange } from "@shared/types/AgentBranchChange";

/** One workspace's canvases held for an agent's branch switch. */
export interface AgentSwitchHold {
  /** The branch that was open when main asked. */
  branch: string | null;
  /** The branch the agent opened; null until main says, and when it opened none. */
  change: AgentBranchChange | null;
  /** Saves are refused from here on. */
  holding: boolean;
  /** Main is done with the switch. */
  ended: boolean;
  /** Each tab's workflow revision when the window answered. */
  readonly revisions: Map<string, number | null>;
  /** Tabs whose unsaved work the open branch cannot take. */
  readonly missing: Set<string>;
  /** Workflows whose canvas was refused a save while held. */
  readonly skipped: Set<string>;
}
