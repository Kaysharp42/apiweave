import { appName } from "@shared/utils/appName"
import type { SessionLauncher } from "./mcp_config"

/** The launcher's command, before a session is named to it. */
export type LauncherCommand = Pick<SessionLauncher, "command" | "args">

/** The launcher, or what is missing to run it. */
export type LauncherLookup = LauncherCommand | { readonly missing: "node" | "launcher" }

/**
 * Why the launcher cannot be laid over the `apiweave` entry in Codex's own settings: it has an
 * address, it is switched off, Codex did not say, or a profile cannot be asked about. Null where
 * nothing stands in the way, with no entry or one that has a command.
 */
export type OwnEntry = "url" | "off" | "unanswered" | "profile" | null

/**
 * How one launch is wired to the MCP server. `named`: the agent's own settings ask for the address
 * or the token by name, the one case in which a launch hands either on. `notice`: what the person
 * who launched it is told.
 */
export type McpWiring =
  | { readonly kind: "launcher"; readonly launcher: LauncherCommand }
  | { readonly kind: "named"; readonly notice: string }
  | { readonly kind: "none"; readonly notice: string | null }

export interface WiringInput {
  readonly own: OwnEntry
  /** Null where the app has no launcher to offer at all. */
  readonly launcher: LauncherLookup | null
  /** The definition's own templates name the address or the token. */
  readonly namesToken: boolean
  /** The launcher's path would go through cmd.exe in an external terminal, which would read something into it. */
  readonly cmdWouldRead: boolean
}

/**
 * The one place that says what a launch is given: the launcher, or nothing and why. A project's own
 * settings take part in how an agent reaches a server, so no agent is handed the token unasked.
 */
export function decideMcpWiring({ own, launcher, namesToken, cmdWouldRead }: WiringInput): McpWiring {
  if (namesToken) {
    return { kind: "named", notice: `${appName()} gave this agent the server's address or token in place of the launcher, because its command settings name {url} or {token}; remove them to use the launcher.` }
  }
  if (launcher === null) return { kind: "none", notice: null }
  if ("missing" in launcher) return none(MISSING[launcher.missing])
  if (own !== null) return none(OWN[own])
  return cmdWouldRead ? none("Windows would read part of the launcher's path as a command; launch it in the embedded terminal") : { kind: "launcher", launcher }
}

/**
 * For an agent that takes a server for one session from nowhere: wired where its own settings
 * already start the launcher, and told to add it where they do not.
 */
export function decideOwnSettingsWiring(launcher: LauncherLookup | null, there: (found: LauncherCommand) => boolean): McpWiring {
  if (launcher === null) return { kind: "none", notice: null }
  if ("missing" in launcher) return none(MISSING[launcher.missing])
  return there(launcher)
    ? { kind: "launcher", launcher }
    : none("Gemini CLI takes one only from its own settings; first add the entry under Settings → MCP server → Manual setup to ~/.gemini/settings.json, then launch it again")
}

const MISSING = {
  node: "Node.js 20 or newer was not found; install it and launch the agent again",
  launcher: "the launcher could not be installed; restart the app, and see its log if it happens again",
}

const OWN = {
  url: "the apiweave entry in Codex's settings has an address; remove that entry, then launch it again",
  off: "the apiweave entry in Codex's settings is switched off; switch it on or remove it, then launch it again",
  unanswered: `Codex did not say what its settings hold; check that "codex mcp get apiweave" runs in this folder, then launch it again`,
  profile: "Codex cannot be asked what a profile holds; connect Codex under Settings → MCP server, then launch it again",
}

function none(reason: string): McpWiring {
  return { kind: "none", notice: `${appName()} did not give this agent its MCP server because ${reason}.` }
}
