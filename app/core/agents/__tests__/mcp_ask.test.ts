import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mcpEntries, mcpEntriesWithin, type AgentRun } from "../mcp_ask"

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
    ["a command that is switched off", `echo '{"enabled":false,"transport":{"type":"stdio"}}'`, "off"],
    ["no entry", `echo "Error: No MCP server named 'apiweave' found." >&2; exit 1`, null],
    ["another failure", `echo "Error: failed to load configuration" >&2; exit 1`, "unanswered"],
    ["something else than an entry", `echo hello`, "unanswered"],
  ])("answers %s", async (_, body, answer) => {
    await expect(mcpEntries.codex(cli(body))).resolves.toBe(answer)
  })

  it.each([
    ["never answers", "sleep 30"],
    ["goes on writing", "yes"],
  ])("does not wait for a CLI that %s", async (_, body) => {
    await expect(mcpEntriesWithin(1_000).codex(cli(body))).resolves.toBe("unanswered")
  })

  it("ends what the CLI started when it gives up on it", async () => {
    await mcpEntriesWithin(1_000).codex(cli(`sleep 30 & echo $! > "${dir}/started"; wait`))

    const started = Number(fs.readFileSync(path.join(dir, "started"), "utf8"))
    await vi.waitFor(() => expect(() => process.kill(started, 0)).toThrow())
  })

  it("reads a short option's value given with `=`, as Codex does", async () => {
    fs.mkdirSync(path.join(dir, "sub"))

    await mcpEntries.codex({ ...cli("exit 1"), argv: ['-c=model="x"', "-C=sub"] })

    expect(calls()[0]).toContain(`${path.join(fs.realpathSync(dir), "sub")} :: --config model="x" -c projects={`)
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

describe("the user's own OpenCode entry", () => {
  it("counts when it has a command and is switched on, in the config the agent's environment names", () => {
    const env = { OPENCODE_CONFIG_DIR: dir }
    expect(mcpEntries.openCodeUserCommand(env)).toBe(false)

    for (const [entry, counts] of [
      [{ type: "local", command: ["node", "x.cjs"] }, true],
      [{ type: "local", command: ["node", "x.cjs"], enabled: false }, false],
      [{ type: "remote", url: "http://127.0.0.1:47271/mcp" }, false],
    ] as const) {
      fs.writeFileSync(path.join(dir, "opencode.json"), JSON.stringify({ mcp: { apiweave: entry } }))
      expect(mcpEntries.openCodeUserCommand(env)).toBe(counts)
    }
  })
})
