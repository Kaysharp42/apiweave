import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { codexEntry, codexEntryWithin, type AgentRun } from "../mcp_ask"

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
    ["a command", `echo '{"transport":{"type":"stdio"}}'`, null],
    ["a command that is switched off", `echo '{"enabled":false,"transport":{"type":"stdio"}}'`, "off"],
    ["no entry", `echo "Error: No MCP server named 'apiweave' found." >&2; exit 1`, null],
    ["another failure", `echo "Error: failed to load configuration" >&2; exit 1`, "unanswered"],
    ["something else than an entry", `echo hello`, "unanswered"],
  ])("answers %s", async (_, body, answer) => {
    await expect(codexEntry(cli(body))).resolves.toBe(answer)
  })

  it("does not wait for a CLI that never answers", async () => {
    await expect(codexEntryWithin(1_000)(cli("sleep 30"))).resolves.toBe("unanswered")
  })

  // A limit of time so long that only the limit of size can end it. The entry after the 2 MB is a good one.
  it("does not read an answer without end", async () => {
    const run = cli(`head -c 2000000 /dev/zero | tr '\\0' ' '; echo '{"transport":{"type":"stdio"}}'`)

    await expect(codexEntryWithin(30_000)(run)).resolves.toBe("unanswered")
  })

  it("ends what the CLI started when it gives up on it", async () => {
    await codexEntryWithin(1_000)(cli(`sleep 30 & echo $! > "${dir}/started"; wait`))

    const started = Number(fs.readFileSync(path.join(dir, "started"), "utf8"))
    await vi.waitFor(() => expect(() => process.kill(started, 0)).toThrow())
  })

  it("reads a short option's value given with `=`, as Codex does", async () => {
    fs.mkdirSync(path.join(dir, "sub"))

    await codexEntry({ ...cli("exit 1"), argv: ['-c=model="x"', "-C=sub"] })

    expect(calls()[0]).toContain(`${path.join(fs.realpathSync(dir), "sub")} :: --config model="x" -c projects={`)
  })

  it("takes a CLI that cannot even be started as one that did not answer", async () => {
    const run = cli("exit 0")

    await expect(codexEntry({ ...run, env: { ...run.env, BROKEN: "a\0b" } })).resolves.toBe("unanswered")
  })

  it("asks with the launch's options, as if every folder above it were trusted, in the folder --cd names", async () => {
    const run = cli("exit 1")
    fs.mkdirSync(path.join(dir, "sub", "deep"), { recursive: true })

    await codexEntry({ ...run, argv: ["--model", "m", "-c", "a=1", "--enable=x", "-C", "sub", "--cd", "sub/deep", "--full-auto"] })

    const [asked] = calls()
    const deep = path.join(fs.realpathSync(dir), "sub", "deep")
    expect(asked).toContain(`${deep} :: --config a=1 --enable x -c projects={`)
    for (const folder of [deep, path.dirname(deep), "/"]) expect(asked).toContain(`"${folder}"={trust_level="trusted"}`)
    expect(asked).toMatch(/mcp get apiweave --json$/)
  })

  it.each([["--profile", "p"], ["-p", "p"], ["--profile=p"], ["-pp"]])("does not ask about a profile, which `mcp get` ignores: %s", async (...argv) => {
    await expect(codexEntry({ ...cli("exit 0"), argv })).resolves.toBe("profile")
    expect(fs.existsSync(path.join(dir, "calls"))).toBe(false)
  })
})
