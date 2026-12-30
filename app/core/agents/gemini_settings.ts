import os from "node:os"
import path from "node:path"
import { SERVER_NAME } from "../mcp/connect/connector"
import { isRecord, lastString, samePath } from "../mcp/connect/json_connector"
import { readJsoncEntry } from "../mcp/connect/jsonc_file"
import type { LauncherCommand } from "./mcp_wiring"

/** Gemini CLI's user settings. `GEMINI_CLI_HOME` stands in for the home folder. */
export function geminiSettingsPath(env: NodeJS.ProcessEnv, home: string = os.homedir()): string {
  return path.join(env["GEMINI_CLI_HOME"] || home, ".gemini", "settings.json")
}

/** Whether the user's own Gemini CLI settings start this install's launcher. */
export function geminiRunsLauncher(env: NodeJS.ProcessEnv, launcher: LauncherCommand): boolean {
  try {
    const entry = readJsoncEntry(geminiSettingsPath(env), ["mcpServers", SERVER_NAME])
    return isRecord(entry) && samePath(lastString(entry["args"]) ?? "", launcher.args.at(-1) ?? "", process.platform)
  } catch {
    // A file that cannot be read hands Gemini nothing either.
    return false
  }
}
