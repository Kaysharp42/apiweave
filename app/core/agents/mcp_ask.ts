import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { openCodeUserEntry } from "../mcp/connect/clients"
import { isRecord } from "../mcp/connect/json_connector"
import { spawnCommandFor } from "./executable"
import { renderConfigEnv } from "./opencode_config"
import type { OwnEntry } from "./mcp_wiring"

/*
 * Codex and OpenCode merge a session's `apiweave` entry into one of their own
 * of the same name. Which entry they would load depends on the folder, the
 * environment and their own rules, so they are asked rather than imitated.
 */

/** One launch, as far as it matters for what the agent would load. */
export interface AgentRun {
  readonly executable: string
  readonly argv: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

export interface McpEntries {
  /** The `apiweave` entry Codex would load for this launch. */
  readonly codex: (run: AgentRun) => Promise<OwnEntry>
  /** The one in the user's own OpenCode config. */
  readonly openCodeUser: (env: NodeJS.ProcessEnv) => "url" | "stdio" | null
  /** Whether anything OpenCode loads lays an `apiweave` entry over the one a launch gives. */
  readonly openCodeProject: (run: AgentRun, configEnv: Readonly<Record<string, string>>, scratchDir: string) => Promise<boolean | "unanswered">
}

const ASK_TIMEOUT_MS = 5_000
/** OpenCode starts a server of its own to answer. */
const OPENCODE_TIMEOUT_MS = 10_000
const PROBE_URL = "http://127.0.0.1:1/apiweave-probe"

interface Answer {
  readonly ok: boolean
  readonly stdout: string
  readonly stderr: string
}

/** Never rejects: a CLI that cannot even be started has not answered, and the launch goes on. */
function ask(run: AgentRun, args: readonly string[], timeout: number): Promise<Answer> {
  return new Promise<Answer>((resolve) => {
    const spawn = spawnCommandFor(run.executable, args, run.env)
    const child = execFile(
      spawn.file,
      [...spawn.args],
      { cwd: run.cwd, env: run.env, timeout, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, windowsHide: true, windowsVerbatimArguments: spawn.verbatim },
      (error, stdout, stderr) => resolve({ ok: error === null, stdout, stderr }),
    )
    // A wrapper that ignores the arguments and waits for input must not wait here.
    child.stdin?.end()
  }).catch((error: unknown) => ({ ok: false, stdout: "", stderr: String(error) }))
}

/** The options of Codex's command line that decide which settings it loads. */
function codexOptions(argv: readonly string[]): { readonly options: string[]; readonly folder?: string; readonly profile: boolean } {
  const options: string[] = []
  let folder: string | undefined
  let profile = false
  for (let at = 0; at < argv.length; at += 1) {
    const argument = argv[at]!
    const equals = argument.startsWith("--") ? argument.indexOf("=") : -1
    const flag = equals < 0 ? argument : argument.slice(0, equals)
    const value = (): string => (equals < 0 ? (argv[(at += 1)] ?? "") : argument.slice(equals + 1))
    if (flag === "-c" || flag === "--config" || flag === "--enable" || flag === "--disable") options.push(flag, value())
    else if (flag === "-C" || flag === "--cd") folder = value()
    else if (flag === "--profile" || /^-p/.test(flag)) profile = true
    else if (/^-c./.test(flag)) options.push(argument)
  }
  return folder === undefined ? { options, profile } : { options, folder, profile }
}

/**
 * Codex loads a folder's own settings only once the folder is trusted, and it
 * asks for that during the launch. So the question is asked as if it were.
 */
function trusting(folder: string): string {
  const folders = new Set<string>()
  for (const start of [folder, realPathOf(folder)]) {
    for (let at = start; !folders.has(at); at = path.dirname(at)) folders.add(at)
  }
  return `projects={${[...folders].map((each) => `${JSON.stringify(each)}={trust_level="trusted"}`).join(",")}}`
}

function realPathOf(folder: string): string {
  try {
    return realpathSync(folder)
  } catch {
    return folder
  }
}

async function codex(run: AgentRun): Promise<OwnEntry> {
  const { options, folder, profile } = codexOptions(run.argv)
  // `codex mcp get` takes a profile and then ignores it.
  if (profile) return "profile"
  const cwd = folder === undefined ? run.cwd : path.resolve(run.cwd, folder)
  const answer = await ask({ ...run, cwd }, [...options, "-c", trusting(cwd), "mcp", "get", "apiweave", "--json"], ASK_TIMEOUT_MS)
  if (!answer.ok) return answer.stderr.includes("No MCP server named 'apiweave' found") ? null : "unanswered"
  const shown = parsed(answer.stdout)
  const transport = isRecord(shown) && isRecord(shown["transport"]) ? shown["transport"]["type"] : undefined
  if (typeof transport !== "string") return "unanswered"
  return transport === "stdio" ? "stdio" : "url"
}

function openCodeUser(env: NodeJS.ProcessEnv): "url" | "stdio" | null {
  let entry: unknown
  try {
    entry = openCodeUserEntry({ env, home: env["HOME"] || os.homedir() })
  } catch {
    // Unreadable to us; OpenCode will say so itself.
    return null
  }
  if (!isRecord(entry)) return null
  if ("url" in entry) return "url"
  return "command" in entry ? "stdio" : null
}

/**
 * OpenCode is shown a config with a probe under our name, and no token. 2.x
 * lists what it loads in order, 1.x prints the merged result.
 */
async function openCodeProject(run: AgentRun, configEnv: Readonly<Record<string, string>>, scratchDir: string): Promise<boolean | "unanswered"> {
  mkdirSync(scratchDir, { recursive: true })
  const probe = path.join(scratchDir, `opencode-probe-${randomUUID()}.json`)
  writeFileSync(probe, JSON.stringify({ mcp: { apiweave: { type: "remote", url: PROBE_URL, enabled: true } } }), { mode: 0o600 })
  try {
    const probed = { ...run, env: { ...run.env, ...renderConfigEnv(configEnv, probe) } }
    const version = /(\d+)\.\d+/.exec((await ask(probed, ["--version"], ASK_TIMEOUT_MS)).stdout)?.[1]
    if (version === undefined) return "unanswered"
    // Without it 2.x answers from a shared background service, which does not see this environment.
    const alone = Number(version) >= 2 ? ["--standalone"] : []
    const answer = await ask(probed, ["debug", "config", ...alone], OPENCODE_TIMEOUT_MS)
    return answer.ok ? laidOver(parsed(answer.stdout), path.basename(probe)) : "unanswered"
  } finally {
    rmSync(probe, { force: true })
  }
}

function laidOver(shown: unknown, probe: string): boolean | "unanswered" {
  if (Array.isArray(shown)) {
    const sources = shown.filter(isRecord)
    const ours = sources.findIndex((source) => typeof source["path"] === "string" && path.basename(source["path"]) === probe)
    if (ours < 0) return "unanswered"
    return sources.slice(ours + 1).some((source) => "apiweave" in serversOf(source["info"]))
  }
  const entry = isRecord(shown) && isRecord(shown["mcp"]) ? shown["mcp"]["apiweave"] : undefined
  if (!isRecord(entry)) return "unanswered"
  return !(entry["type"] === "remote" && entry["url"] === PROBE_URL && entry["enabled"] === true)
}

function serversOf(info: unknown): Record<string, unknown> {
  const mcp = isRecord(info) ? info["mcp"] : undefined
  return isRecord(mcp) && isRecord(mcp["servers"]) ? mcp["servers"] : {}
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export const mcpEntries: McpEntries = { codex, openCodeUser, openCodeProject }
