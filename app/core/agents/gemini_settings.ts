import os from "node:os"
import path from "node:path"
import { SERVER_NAME } from "../mcp/connect/connector"
import { isRecord, lastString, samePath } from "../mcp/connect/json_connector"
import { readJsoncEntry } from "../mcp/connect/jsonc_file"
import type { LauncherCommand } from "./mcp_wiring"

/** Whether the user's own Gemini CLI settings start this install's launcher. */
export function geminiRunsLauncher(env: NodeJS.ProcessEnv, launcher: LauncherCommand): boolean {
  const file = path.join(env["GEMINI_CLI_HOME"] || os.homedir(), ".gemini", "settings.json")
  try {
    const entry = readJsoncEntry(file, ["mcpServers", SERVER_NAME])
    return isRecord(entry) && samePath(lastString(entry["args"]) ?? "", launcher.args.at(-1) ?? "", process.platform)
  } catch {
    // A file that cannot be read hands Gemini nothing either.
    return false
  }
}
