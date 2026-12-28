import { z } from "zod"
import { PAGE_MEMORY_KEY, PAGE_MEMORY_MAX_VALUE } from "@shared/constants/pageMemory"
import { getLogger } from "../logging/logger"

const log = getLogger("page-memory")
const MAX_BYTES = 256 * 1024

/** Where a host keeps what the page remembers: one text, which only this module reads and writes. */
export interface HostMemory {
  read(): string | undefined
  write(text: string): void
}

/** What `text` holds of the page's memory. Anything else in it is dropped. */
function entriesOf(text: string | undefined): Record<string, string> {
  try {
    const stored = z.record(z.string(), z.unknown()).parse(JSON.parse(text ?? "{}"))
    return Object.fromEntries(
      Object.entries(stored).filter((entry): entry is [string, string] =>
        PAGE_MEMORY_KEY.test(entry[0]) && typeof entry[1] === "string" && entry[1].length <= PAGE_MEMORY_MAX_VALUE),
    )
  } catch {
    return {}
  }
}

export function pageMemory(memory: HostMemory) {
  return {
    /** What a page is handed. A store that cannot be read hands it nothing. */
    all: (): Record<string, string> => {
      try {
        return entriesOf(memory.read())
      } catch (error) {
        log.warn("could not read what the page remembers", error)
        return {}
      }
    },
    /** One key, onto what the store holds now: two open pages keep each other's other keys. */
    remember: (key: string, value: string | null): void => {
      const next = entriesOf(memory.read())
      if (value === null) delete next[key]
      else next[key] = value
      const text = JSON.stringify(next)
      if (Buffer.byteLength(text) > MAX_BYTES) throw new Error("the page remembers too much")
      memory.write(text)
    },
  }
}
