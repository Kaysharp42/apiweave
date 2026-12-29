import { describe, expect, it } from "vitest"
import { decideMcpWiring, type McpWiring, type OwnEntry, type WiringInput } from "../mcp_wiring"

const LAUNCHER = { command: "node", args: ["/data/apiweave-mcp.cjs"] }
const FINE: WiringInput = { own: null, launcher: LAUNCHER, namesToken: false, cmdWouldRead: false, openCode: false }

const said = (wiring: McpWiring): string => `${wiring.kind} ${"notice" in wiring ? (wiring.notice ?? "") : ""}`

describe("decideMcpWiring", () => {
  it.each<[string, Partial<WiringInput>, RegExp]>([
    ["all is well", {}, /^launcher $/],
    ["no Node.js", { launcher: { missing: "node" } }, /^token .*Node\.js 20 or newer was not found; install it/],
    ["the launcher was not installed", { launcher: { missing: "launcher" } }, /^token .*launcher could not be installed; restart/],
    ["an address of the agent's own", { own: "url" }, /^token .*entry with an address; remove that entry/],
    ["a path cmd.exe would read", { cmdWouldRead: true }, /^token .*embedded terminal/],
    ["templates that name the token", { namesToken: true }, /^token .*\{url\} or \{token\}; remove them/],
    ["a command entry and no launcher", { own: "stdio", launcher: { missing: "node" } }, /^own $/],
    ["a command entry and templates that name the address", { own: "stdio", namesToken: true }, /^own $/],
    ["a command entry", { own: "stdio" }, /^launcher $/],
    ["no launcher offered at all", { launcher: null }, /^token $/],
    ["no answer", { own: "unanswered" }, /^none .*did not say what its settings hold; check/],
    ["a profile", { own: "profile" }, /^none .*profile holds; connect Codex/],
    ["an entry that is switched off", { own: "off" }, /^none .*switched off; switch it on or remove it/],
    ["OpenCode and all is well", { openCode: true }, /^launcher $/],
    ["OpenCode and no Node.js", { openCode: true, launcher: { missing: "node" } }, /^none .*did not give .*Node\.js 20 or newer/],
    ["OpenCode and templates that name the token", { openCode: true, namesToken: true }, /^none .*\{url\} or \{token\}/],
    ["OpenCode with a command entry and no launcher", { openCode: true, own: "stdio", launcher: { missing: "node" } }, /^own $/],
    ["OpenCode where no launcher is offered", { openCode: true, launcher: null }, /^none $/],
  ])("%s", (_, input, expected) => {
    expect(said(decideMcpWiring({ ...FINE, ...input }))).toMatch(expected)
  })

  it("never gives OpenCode the token", () => {
    const owns: OwnEntry[] = ["url", "stdio", "off", null, "unanswered", "profile"]
    const launchers = [LAUNCHER, { missing: "node" as const }, { missing: "launcher" as const }, null]
    for (const own of owns)
      for (const launcher of launchers)
        for (const namesToken of [false, true])
          for (const cmdWouldRead of [false, true])
            expect(decideMcpWiring({ own, launcher, namesToken, cmdWouldRead, openCode: true }).kind).not.toBe("token")
  })
})
