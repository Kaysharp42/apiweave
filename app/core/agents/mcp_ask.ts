import { execFile, spawn, type ChildProcess } from "node:child_process"
import { realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import { openCodeUserEntry } from "../mcp/connect/clients"
import { isRecord } from "../mcp/connect/json_connector"
import { spawnCommandFor } from "./executable"
import type { OwnEntry } from "./mcp_wiring"

/*
 * Codex merges a session's `apiweave` entry into one of its own of the same
 * name. Which entry it would load depends on the folder, the environment and its
 * own rules, so it is asked rather than imitated.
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
  /** Whether the user's own OpenCode config has an `apiweave` entry with a command, switched on. */
  readonly openCodeUserCommand: (env: NodeJS.ProcessEnv) => boolean
}

const ASK_TIMEOUT_MS = 5_000
/** Far more than one entry takes; a program that goes on writing is not answering. */
const MAX_ANSWER_CHARS = 1024 * 1024

interface Answer {
  readonly ok: boolean
  readonly stdout: string
  readonly stderr: string
}

/** Never rejects: a CLI that cannot even be started has not answered, and the launch goes on. */
function ask(run: AgentRun, args: readonly string[], limitMs: number): Promise<Answer> {
  return new Promise<Answer>((resolve) => {
    const command = spawnCommandFor(run.executable, args, run.env)
    const child = spawn(command.file, [...command.args], {
      cwd: run.cwd,
      env: run.env,
      // A group of its own: a CLI from npm is a script that starts the real program, and both have to end.
      detached: process.platform !== "win32",
      // Closed, so that a wrapper that ignores the arguments and waits for input does not wait here.
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: command.verbatim,
    })
    let stdout = ""
    let stderr = ""
    const answered = (ok: boolean): void => {
      clearTimeout(limit)
      resolve({ ok, stdout, stderr })
    }
    const giveUp = (): void => {
      endTree(child)
      child.stdout.destroy()
      child.stderr.destroy()
      answered(false)
    }
    const limit = setTimeout(giveUp, limitMs)
    const read = (text: string): string => {
      if (stdout.length + stderr.length + text.length <= MAX_ANSWER_CHARS) return text
      giveUp()
      return ""
    }
    child.stdout.setEncoding("utf8").on("data", (text: string) => (stdout += read(text)))
    child.stderr.setEncoding("utf8").on("data", (text: string) => (stderr += read(text)))
    child.on("error", () => answered(false))
    child.on("close", (code) => answered(code === 0))
  }).catch((error: unknown) => ({ ok: false, stdout: "", stderr: String(error) }))
}

function endTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => child.kill())
    return
  }
  try {
    process.kill(-child.pid, "SIGKILL")
  } catch {
    // Gone already.
  }
}

/** The options of Codex's command line that decide which settings it loads. */
function codexOptions(argv: readonly string[]): { readonly options: string[]; readonly folder: string | undefined; readonly profile: boolean } {
  const { tokens } = parseArgs({
    args: [...argv],
    strict: false,
    tokens: true,
    options: {
      config: { type: "string", short: "c" },
      enable: { type: "string" },
      disable: { type: "string" },
      cd: { type: "string", short: "C" },
      profile: { type: "string", short: "p" },
    },
  })
  const given = tokens.flatMap((token) => {
    if (token.kind !== "option") return []
    // Codex reads `-c=x` as `x`; `parseArgs` keeps the `=` of a short option.
    const short = token.inlineValue === true && !token.rawName.startsWith("--")
    return [{ name: token.name, value: (short ? token.value?.replace(/^=/, "") : token.value) ?? "" }]
  })
  return {
    options: given.flatMap(({ name, value }) => (["config", "enable", "disable"].includes(name) ? [`--${name}`, value] : [])),
    folder: given.filter(({ name }) => name === "cd").at(-1)?.value,
    profile: given.some(({ name }) => name === "profile"),
  }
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

async function codex(run: AgentRun, limitMs: number): Promise<OwnEntry> {
  const { options, folder, profile } = codexOptions(run.argv)
  // `codex mcp get` takes a profile and then ignores it.
  if (profile) return "profile"
  const cwd = path.resolve(run.cwd, folder ?? ".")
  const answer = await ask({ ...run, cwd }, [...options, "-c", trusting(cwd), "mcp", "get", "apiweave", "--json"], limitMs)
  if (!answer.ok) return answer.stderr.includes("No MCP server named 'apiweave' found") ? null : "unanswered"
  const shown = parsed(answer.stdout)
  if (!isRecord(shown) || !isRecord(shown["transport"])) return "unanswered"
  const transport = shown["transport"]["type"]
  if (typeof transport !== "string") return "unanswered"
  // What a launch adds does not switch an entry back on.
  if (shown["enabled"] === false) return "off"
  return transport === "stdio" ? "stdio" : "url"
}

function openCodeUserCommand(env: NodeJS.ProcessEnv): boolean {
  let entry: unknown
  try {
    entry = openCodeUserEntry({ env, home: env["HOME"] || os.homedir() })
  } catch {
    // Unreadable to us; OpenCode will say so itself.
    return false
  }
  return isRecord(entry) && "command" in entry && entry["enabled"] !== false
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** `limitMs` is how long Codex may take to answer. */
export function mcpEntriesWithin(limitMs: number): McpEntries {
  return { codex: (run) => codex(run, limitMs), openCodeUserCommand }
}

export const mcpEntries: McpEntries = mcpEntriesWithin(ASK_TIMEOUT_MS)
