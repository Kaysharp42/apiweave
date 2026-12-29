import { z } from "zod"
import { PAGE_MEMORY_MAX_VALUE, isPageKey, type PageKey } from "@shared/constants/pageMemory"
import { isThemePreference } from "@shared/constants/themeIds"
import type { ThemePreference } from "@shared/types/ThemePreference"
import { getLogger } from "../logging/logger"

const log = getLogger("page-memory")
const MAX_BYTES = 256 * 1024

/**
 * Where a host keeps what the page remembers: one text, which only this module reads and writes.
 * `write` replaces it as a whole or not at all, since a text cut short cannot be read.
 */
export interface HostMemory {
  read(): string | undefined
  write(text: string): void
}

/** What a page is handed while the store cannot be read: only auto-save off, so that one who turned it off finds it off. */
const UNREADABLE: Readonly<Record<string, string>> = { autoSaveEnabled: "false", "apiweave:v1:autoSaveEnabled": "false" } satisfies Partial<Record<PageKey, string>>

/** What `text` holds of the page's memory; anything else in it is dropped. Throws when it is not a JSON object. */
function entriesOf(text: string | undefined): Record<string, string> {
  const stored = z.record(z.string(), z.unknown()).parse(JSON.parse(text ?? "{}"))
  return Object.fromEntries(
    Object.entries(stored).filter((entry): entry is [string, string] =>
      isPageKey(entry[0]) && typeof entry[1] === "string" && entry[1].length <= PAGE_MEMORY_MAX_VALUE),
  )
}

export function pageMemory(memory: HostMemory) {
  let unreadable = false
  /**
   * Set once a page was handed nothing of the store. The host cannot tell its pages apart, as the tabs
   * of a browser send one sign-in, so it then writes for none of them until it starts again.
   */
  let closed = false
  const load = (): Record<string, string> | undefined => {
    try {
      const entries = entriesOf(memory.read())
      unreadable = false
      return entries
    } catch (error) {
      if (!unreadable) log.warn("what the page remembers cannot be read; it is left as it is", error)
      unreadable = true
      return undefined
    }
  }
  return {
    /** What a page is handed. */
    all: (): Readonly<Record<string, string>> => {
      const entries = load()
      if (entries === undefined) closed = true
      return entries ?? UNREADABLE
    },
    /**
     * The theme chosen, for the first paint. A browser that is not signed in gets it too, so only a
     * known name is given, and a store that cannot be read here closes nothing.
     */
    theme: (): ThemePreference | undefined => {
      const entries = load()
      const theme = entries?.["apiweave:v1:themePreference"] ?? entries?.["themePreference"]
      return isThemePreference(theme) ? theme : undefined
    },
    /** One key, onto what the store holds now: two open pages keep each other's other keys. */
    remember: (key: string, value: string | null): void => {
      const next = closed ? undefined : load()
      if (next === undefined) return
      if (value === null) delete next[key]
      else next[key] = value
      const text = JSON.stringify(next)
      if (Buffer.byteLength(text) > MAX_BYTES) throw new Error("the page remembers too much")
      memory.write(text)
    },
  }
}
