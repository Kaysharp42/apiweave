import { GENERATED_NAME } from "./target_identity"

/** The chain part Playwright puts between an iframe and what is inside it. */
const ENTER_FRAME = "internal:control=enter-frame"

/**
 * Split a selector on its top-level `>>`, never inside a quoted string. Null
 * when a quote is left open or a part is empty: such a selector is kept whole.
 */
function splitChain(selector: string): string[] | null {
  const parts: string[] = []
  let start = 0
  let quote: string | null = null
  for (let index = 0; index < selector.length; index++) {
    const char = selector[index]
    if (quote !== null) {
      if (char === "\\") index++
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === ">" && selector[index + 1] === ">") {
      parts.push(selector.slice(start, index).trim())
      start = index + 2
      index++
    }
  }
  if (quote !== null) return null
  parts.push(selector.slice(start).trim())
  return parts.every((part) => part !== "") ? parts : null
}

/** An iframe named by its own `name`, `title` or `id`, as Playwright's recorder writes it. */
const NAMED_FRAME = /^(?:i?frame\[(?:name|title)="((?:[^"\\]|\\.)+)"\]|#((?:[\w-]|\\.)+))$/

/**
 * The CSS of the one iframe a recorded selector points into, `""` for the page
 * itself, or null when the iframe is nested, or known only by its position or
 * by a generated name: acting there would be a guess.
 */
export function recordedFrame(selector: string): string | null {
  if (!selector.includes("internal:control=")) return ""
  const parts = splitChain(selector)
  if (parts === null || parts[1] !== ENTER_FRAME || parts.slice(2).some((part) => part.startsWith("internal:control="))) return null
  const name = NAMED_FRAME.exec(parts[0] ?? "")
  return name === null || GENERATED_NAME.test(name[1] ?? name[2] ?? "") ? null : parts[0]!
}
