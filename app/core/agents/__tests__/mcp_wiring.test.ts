import { describe, expect, it } from "vitest"
import { decideMcpWiring, type McpWiring, type WiringInput } from "../mcp_wiring"

const LAUNCHER = { command: "node", args: ["/data/apiweave-mcp.cjs"] }
const FINE: WiringInput = { own: null, launcher: LAUNCHER, namesToken: false, cmdWouldRead: false }

const said = (wiring: McpWiring): string => `${wiring.kind} ${"notice" in wiring ? (wiring.notice ?? "") : ""}`

describe("decideMcpWiring", () => {
  it.each<[string, Partial<WiringInput>, RegExp]>([
    ["all is well", {}, /^launcher $/],
    ["no Node.js", { launcher: { missing: "node" } }, /^none .*did not give .*Node\.js 20 or newer was not found; install it/],
    ["the launcher was not installed", { launcher: { missing: "launcher" } }, /^none .*launcher could not be installed; restart/],
    ["no launcher offered at all", { launcher: null }, /^none $/],
    ["a path cmd.exe would read", { cmdWouldRead: true }, /^none .*embedded terminal/],
    ["an entry with an address", { own: "url" }, /^none .*has an address; remove that entry/],
    ["an entry that is switched off", { own: "off" }, /^none .*switched off; switch it on or remove it/],
    ["no answer", { own: "unanswered" }, /^none .*did not say what its settings hold; check/],
    ["a profile", { own: "profile" }, /^none .*profile holds; connect Codex/],
    ["settings that name the address or the token", { namesToken: true }, /^named .*\{url\} or \{token\}; remove them/],
    ["such settings and no launcher", { namesToken: true, launcher: { missing: "node" } }, /^named /],
  ])("%s", (_, input, expected) => {
    expect(said(decideMcpWiring({ ...FINE, ...input }))).toMatch(expected)
  })
})
