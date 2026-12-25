import type { AgentOutputEvent } from "./AgentOutputEvent"
import type { AgentsBridge } from "./AgentsBridge"

/**
 * `window.__APIWEAVE_AGENTS__` in a browser. Everything the window's has but
 * the output port, which cannot leave the app: a terminal's output is handed
 * over here instead. Resolves null when the session has none to show.
 */
export interface WebAgentsBridge extends Omit<AgentsBridge, "attach"> {
  readonly attachOutput: (
    sessionId: string,
    onEvent: (event: AgentOutputEvent) => void,
  ) => Promise<(() => void) | null>
}
