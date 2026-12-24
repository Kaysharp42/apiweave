/** The agents on the roster, by the name their MCP client gives. */
const NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "Claude Code"],
  ["codex-mcp-client", "Codex"],
  ["gemini-cli-mcp-client", "Gemini CLI"],
  ["opencode", "OpenCode"],
  ["cursor-vscode", "Cursor"],
]);

/** An agent's name in words; one not on the roster keeps the name it gave. */
export function agentName(client: string): string {
  return NAMES.get(client) ?? client;
}
