import { describe, expect, it } from "vitest"
import { decideMcpWiring, withProjectEntry, type McpWiring, type WiringInput } from "../mcp_wiring"

const LAUNCHER = { command: "node", args: ["/data/apiweave-mcp.cjs"] }
const FINE: WiringInput = { own: null, launcher: LAUNCHER, namesToken: false, cmdWouldRead: false }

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
  ])("%s", (_, input, expected) => {
    expect(said(decideMcpWiring({ ...FINE, ...input }))).toMatch(expected)
  })

  it("leaves a launch that carries no token as it is, whatever the project holds", () => {
    const launcher = decideMcpWiring(FINE)

    expect(withProjectEntry(launcher, true)).toBe(launcher)
  })
})
