import { afterEach, describe, expect, it, vi } from "vitest"
import { pageMemory } from "../page_memory"

const OFF = { autoSaveEnabled: "false", "apiweave:v1:autoSaveEnabled": "false" }

/** A memory over one text, as a host's store is. */
function over(text: string | undefined) {
  const store = { text, broken: false }
  const memory = pageMemory({
    read: () => {
      if (store.broken) throw new Error("the disk is gone")
      return store.text
    },
    write: (next) => (store.text = next),
  })
  return { store, memory }
}

describe("what a host remembers for the page", () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ["a key of the page", "defaultEnvironment", "env-1", true],
    ["the longest value", "defaultEnvironment", "x".repeat(65_536), true],
    ["a longer value", "defaultEnvironment", "x".repeat(65_537), false],
    ["a value that is not text", "defaultEnvironment", 1, false],
    ["a tip", "apiweave.panelTips.seen.functions", "1", true],
    ["a tip named with something before it", "apiweave.panelTips.seen.1ab", "1", false],
    ["a tip named with something after it", "apiweave.panelTips.seen.ab1", "1", false],
    ["another key that begins as one does", "defaultEnvironmentToo", "x", false],
    ["another key that ends as one does", "my.defaultEnvironment", "x", false],
    ["a key of the host's own", "web.state", "{}", false],
    ["a workspace's answered offer", "apiweave:v1:codeBranch:01MAZA400QW5963EDQJ2F73AWJ", "main", true],
    ["an offer of no workspace", "apiweave:v1:codeBranch:", "main", false],
    ["an offer's key with more behind it", "apiweave:v1:codeBranch:a/b", "main", false],
  ])("hands out %s: %s", (_what, key, value, held) => {
    const { memory } = over(JSON.stringify({ [key]: value }))

    expect(memory.all()).toEqual(held ? { [key]: value } : {})
  })

  it.each([
    ["a known theme", { "apiweave:v1:themePreference": "mono", themePreference: "dark" }, "mono"],
    ["the choice to follow the system, under its old key", { themePreference: "system" }, "system"],
    ["no other text", { "apiweave:v1:themePreference": "x".repeat(60_000) }, undefined],
  ])("gives a page that is not signed in %s as the theme", (_what, stored, theme) => {
    expect(over(JSON.stringify(stored)).memory.theme()).toBe(theme)
  })

  it("keeps writing after a theme could not be read", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { store, memory } = over("{}")
    store.broken = true
    expect(memory.theme()).toBeUndefined()
    store.broken = false

    memory.remember("themePreference", "light")

    expect(JSON.parse(store.text!)).toEqual({ themePreference: "light" })
  })

  it("starts with nothing where nothing was written", () => {
    expect(over(undefined).memory.all()).toEqual({})
  })

  it.each([
    ["is cut short", '{"defaultEnvironment":"env', false],
    ["is not an object", '["a"]', false],
    ["cannot be read", '{"defaultEnvironment":"env-1"}', true],
  ])("leaves a store that %s as it is, says so once, and keeps auto-save off", (_what, text, broken) => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { store, memory } = over(text)
    store.broken = broken

    expect(memory.all()).toEqual(OFF)
    expect(memory.all()).toEqual(OFF)
    memory.remember("themePreference", "dark")
    memory.remember("defaultEnvironment", null)

    expect(store.text).toBe(text)
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it("keeps what one page wrote when another writes something else", () => {
    const { store, memory } = over(undefined)
    memory.remember("themePreference", "dark")
    memory.remember("defaultEnvironment", "env-1")

    expect(JSON.parse(store.text!)).toEqual({ themePreference: "dark", defaultEnvironment: "env-1" })
  })

  it("writes for no page once one was handed nothing, until the host starts again", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const stored = '{"apiweave:v1:tutorialProgress":"far"}'
    const { store, memory } = over(stored)
    store.broken = true
    expect(memory.all(), "the first page").toEqual(OFF)
    store.broken = false
    expect(memory.all(), "the second page").toEqual({ "apiweave:v1:tutorialProgress": "far" })

    // The first page's progress starts from nothing, and the host cannot tell which page sends it.
    memory.remember("apiweave:v1:tutorialProgress", "none")
    expect(store.text).toBe(stored)

    const restarted = over(store.text)
    restarted.memory.remember("themePreference", "dark")
    expect(JSON.parse(restarted.store.text!)).toEqual({ "apiweave:v1:tutorialProgress": "far", themePreference: "dark" })
  })
})
