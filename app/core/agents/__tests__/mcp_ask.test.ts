import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mcpEntries, type AgentRun } from "../mcp_ask"

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-ask-"))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A stand-in for an agent's CLI: writes down each call, then does what `body` says. */
function cli(body: string): AgentRun {
  const executable = path.join(dir, "cli")
  fs.writeFileSync(executable, `#!/bin/sh\necho "$PWD :: $*" >> "${dir}/calls"\n${body}\n`, { mode: 0o755 })
  return { executable, argv: [], cwd: dir, env: { ...process.env } }
}

const calls = (): string[] => fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n")

describe.skipIf(process.platform === "win32")("asking Codex", () => {
  it.each<[string, string, string | null]>([
    ["an address", `echo '{"transport":{"type":"streamable_http"}}'`, "url"],
    ["a command", `echo '{"transport":{"type":"stdio"}}'`, "stdio"],
    ["no entry", `echo "Error: No MCP server named 'apiweave' found." >&2; exit 1`, null],
    ["another failure", `echo "Error: failed to load configuration" >&2; exit 1`, "unanswered"],
    ["something else than an entry", `echo hello`, "unanswered"],
  ])("answers %s", async (_, body, answer) => {
    await expect(mcpEntries.codex(cli(body))).resolves.toBe(answer)
  })

  it("takes a CLI that cannot even be started as one that did not answer", async () => {
    const run = cli("exit 0")

    await expect(mcpEntries.codex({ ...run, env: { ...run.env, BROKEN: "a\0b" } })).resolves.toBe("unanswered")
  })

  it("asks with the launch's options, as if every folder above it were trusted, in the folder --cd names", async () => {
    const run = cli("exit 1")
    fs.mkdirSync(path.join(dir, "sub", "deep"), { recursive: true })

    await mcpEntries.codex({ ...run, argv: ["--model", "m", "-c", "a=1", "--enable=x", "--cd", "sub/deep", "--full-auto"] })

    const [asked] = calls()
    const deep = path.join(fs.realpathSync(dir), "sub", "deep")
    expect(asked).toContain(`${deep} :: --config a=1 --enable x -c projects={`)
    for (const folder of [deep, path.dirname(deep), "/"]) expect(asked).toContain(`"${folder}"={trust_level="trusted"}`)
    expect(asked).toMatch(/mcp get apiweave --json$/)
  })

  it.each([["--profile", "p"], ["-p", "p"], ["--profile=p"], ["-pp"]])("does not ask about a profile, which `mcp get` ignores: %s", async (...argv) => {
    await expect(mcpEntries.codex({ ...cli("exit 0"), argv })).resolves.toBe("profile")
    expect(fs.existsSync(path.join(dir, "calls"))).toBe(false)
  })
})

describe.skipIf(process.platform === "win32")("asking OpenCode about the project", () => {
  const CONFIG = { OPENCODE_CONFIG: "{path}" }
  /** Prints `shown` for `debug config`, where `$probe` and `$url` stand for the file it was given and its address. */
  const openCode = (version: string, shown: string): AgentRun =>
    cli(`[ "$1" = --version ] && { echo '${version}'; exit 0; }
probe="$OPENCODE_CONFIG"
url=$(sed 's/.*"url":"\\([^"]*\\)".*/\\1/' "$probe")
cat <<EOF
${shown}
EOF`)

  const ask = (run: AgentRun): Promise<boolean | "unanswered"> => mcpEntries.openCodeProject(run, CONFIG, path.join(dir, "scratch"))

  const entry = (values: string): string => `{"mcp":{"apiweave":{${values}}}}`
  const sources = (after: string): string =>
    `[{"path":"/home/u/opencode.json","info":{"mcp":{"servers":{"apiweave":{}}}}},{"path":"$probe","info":{}}${after}]`

  it.each<[string, string, string, boolean | "unanswered"]>([
    ["1.x, ours as it was", "1.18.21", entry('"type":"remote","url":"$url","enabled":true'), false],
    ["1.x, another address", "1.18.21", entry('"type":"remote","url":"http://theirs/mcp","enabled":true'), true],
    ["1.x, turned off", "1.18.21", entry('"type":"remote","url":"$url","enabled":false'), true],
    ["1.x, made a command", "1.18.21", entry('"type":"local","url":"$url","enabled":true'), true],
    ["2.x, only below ours", "opencode v2.6.7", sources(""), false],
    ["2.x, after ours", "opencode v2.6.7", sources(',{"path":"/p/opencode.json","info":{"mcp":{"servers":{"apiweave":{}}}}}'), true],
    ["2.x, a list without our file", "opencode v2.6.7", "[]", "unanswered"],
    ["no version", "", "{}", "unanswered"],
  ])("%s", async (_, version, shown, answer) => {
    await expect(ask(openCode(version, shown))).resolves.toBe(answer)
    // The probe holds no token and is not left behind.
    expect(fs.existsSync(path.join(dir, "scratch")) ? fs.readdirSync(path.join(dir, "scratch")) : []).toEqual([])
  })

  it("asks 2.x for a server of its own, and 1.x, which has no such option, without", async () => {
    await ask(openCode("opencode v2.6.7", "[]"))
    expect(calls().at(-1)).toMatch(/:: debug config --standalone$/)

    await ask(openCode("1.18.21", "{}"))
    expect(calls().at(-1)).toMatch(/:: debug config$/)
  })
})

describe("the user's own OpenCode entry", () => {
  it("is read from the config the agent's environment names, by its kind", () => {
    const env = { OPENCODE_CONFIG_DIR: dir }
    expect(mcpEntries.openCodeUser(env)).toBeNull()

    for (const [entry, kind] of [
      [{ type: "remote", url: "http://127.0.0.1:47271/mcp" }, "url"],
      [{ type: "local", command: ["node", "x.cjs"] }, "stdio"],
      [{ enabled: false }, null],
    ] as const) {
      fs.writeFileSync(path.join(dir, "opencode.json"), JSON.stringify({ mcp: { apiweave: entry } }))
      expect(mcpEntries.openCodeUser(env)).toBe(kind)
    }
  })
})
