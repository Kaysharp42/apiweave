import { appName } from "@shared/utils/appName"
import type { SessionLauncher } from "./mcp_config"

/** The launcher's command, before a session is named to it. */
export type LauncherCommand = Pick<SessionLauncher, "command" | "args">

/** The launcher, or what is missing to run it. */
export type LauncherLookup = LauncherCommand | { readonly missing: "node" | "launcher" }

/**
 * What the agent's own settings hold under `apiweave`, as far as it can be said:
 * `unanswered` when the agent did not say, `profile` when it cannot be asked.
 */
export type OwnEntry = "url" | "stdio" | null | "unanswered" | "profile"

/**
 * How one launch is wired to the MCP server. `own`: the entry in the agent's own
 * settings serves. `notice`: what the person who launched it is told.
 */
export type McpWiring =
  | { readonly kind: "launcher"; readonly launcher: LauncherCommand }
  | { readonly kind: "token"; readonly notice: string | null }
  | { readonly kind: "own" }
  | { readonly kind: "none"; readonly notice: string | null }

export interface WiringInput {
  readonly own: OwnEntry
  /** Null where the app has no launcher to offer at all. */
  readonly launcher: LauncherLookup | null
  /** The definition's own templates name the address or the token, launcher or not. */
  readonly namesToken: boolean
  /** The launcher's path would go through cmd.exe in an external terminal, which would read something into it. */
  readonly cmdWouldRead: boolean
}

/** The one place that says why an agent was not given the launcher. */
export function decideMcpWiring(input: WiringInput): McpWiring {
  const { own, launcher } = input
  if (own === "profile") {
    return none(`did not give this agent its MCP server because Codex cannot be asked what a profile holds; connect Codex under Settings → MCP server, then launch it again.`)
  }
  if (own === "unanswered") {
    return none(`did not give this agent its MCP server because Codex did not say what its settings hold; check that "codex mcp get apiweave" runs in this folder, then launch it again.`)
  }
  const reason = whyNotTheLauncher(input)
  if (reason === null && launcher !== null && !("missing" in launcher)) return { kind: "launcher", launcher }
  // Codex and OpenCode cannot load an address laid over an entry that has a command.
  if (own === "stdio") return { kind: "own" }
  return { kind: "token", notice: reason === null ? null : `${appName()} gave this agent the MCP token itself because ${reason}.` }
}

function whyNotTheLauncher({ own, launcher, namesToken, cmdWouldRead }: WiringInput): string | null {
  if (namesToken) return "its command settings name {url} or {token}; remove them to use the launcher"
  if (own === "url") return "its own settings have an apiweave entry with an address; remove that entry to use the launcher"
  if (launcher !== null && "missing" in launcher) return MISSING[launcher.missing]
  return cmdWouldRead ? "Windows would read part of the launcher's path as a command; launch it in the embedded terminal" : null
}

/**
 * OpenCode lays a project's settings over what a launch gives it. So where the
 * project has an `apiweave` entry, no token goes into the launch.
 */
export function withProjectEntry(wiring: McpWiring, project: boolean | "unanswered"): McpWiring {
  if (wiring.kind !== "token" || project === false) return wiring
  return project === true
    ? { kind: "none", notice: `This project has its own apiweave entry, so ${appName()} gave the agent none.` }
    : none(`did not give this agent its MCP server because OpenCode did not say what this project's settings hold; launch it again.`)
}

const MISSING = {
  node: "Node.js 20 or newer was not found; install it and launch the agent again",
  launcher: "the launcher could not be installed; restart the app, and see its log if it happens again",
}

function none(rest: string): McpWiring {
  return { kind: "none", notice: `${appName()} ${rest}` }
}
