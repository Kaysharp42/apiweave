import { toast } from "sonner";
import type { AgentSession } from "@shared/types/AgentSession";

/** What main says about a launch: why the agent got the token itself, or no MCP server. */
export function showLaunchNotice({ notice }: Pick<AgentSession, "notice">): void {
  // Long enough to read, and to act on, while the agent starts beside it.
  if (notice !== undefined) toast.warning(notice, { duration: 30_000, closeButton: true });
}
