import { z } from "zod"
import type { JsonValue } from "../types/JsonValue"

// A response that JSON.parse accepts can exhaust the call stack in z.json().
// Validate run evidence iteratively, including at the IPC output boundary.
export const RunJsonValueSchema = z.custom<JsonValue>((value) => {
  const pending: unknown[] = [value]
  const ancestors = new Set<object>()
  const leave = Symbol()
  while (pending.length > 0) {
    const item = pending.pop()
    if (item === leave) {
      ancestors.delete(pending.pop() as object)
      continue
    }
    if (item === null || typeof item === "string" || typeof item === "boolean" || Number.isFinite(item)) continue
    if (!Array.isArray(item) && !z.util.isPlainObject(item)) return false
    if (ancestors.has(item)) return false
    ancestors.add(item)
    pending.push(item, leave)
    for (const child of Array.isArray(item) ? item : Object.values(item)) pending.push(child)
  }
  return true
})
