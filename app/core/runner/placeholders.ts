import type { DynamicFunctions } from "./dynamic_functions"

/*
 * What stands in `{{…}}`, read one way: a run fills by it, and an import of a
 * foreign file decides by it what such a file may ask for.
 */

/*
 * `{{…}}`. The end may also be one `}` or the end of the text: a run of text that no `}}` closes is
 * then taken in one match, so the time grows in line with the text, also for a large file full of
 * `{`. Only a match that ends in `}}` is a placeholder.
 */
const SPAN_RE = /\{\{([^}]+)(\}\}|\}|$)/g

/** `text` with each placeholder replaced by what `fill` answers for it. */
export function replacePlaceholders(text: string, fill: (match: string, inner: string) => string): string {
  return text.replace(SPAN_RE, (match, inner: string, end: string) => (end === "}}" ? fill(match, inner) : match))
}

/** The placeholders of `text`, in order: the match is `[0]`, what stands between the braces `[1]`. */
export function findPlaceholders(text: string): RegExpExecArray[] {
  return [...text.matchAll(SPAN_RE)].filter((found) => found[2] === "}}")
}

const CALL_RE = /^([a-zA-Z_][a-zA-Z0-9_]*)\((.*)\)$/

/** An environment value, a workflow variable or the data row: the scope, then the path into it. */
export const SCOPE_RE = /^(env|variables|data)\.(.*)$/s

export type Placeholder =
  /** A dynamic function: it makes its value and reads nothing. */
  | { readonly kind: "call"; readonly make: (...args: string[]) => string; readonly args: readonly string[] }
  | { readonly kind: "secrets"; readonly name: string }
  /** An environment value, a workflow variable or the iteration's data row. */
  | { readonly kind: "env" | "variables" | "data"; readonly path: string }
  /** `{{prev…}}`: the result of a step before. */
  | { readonly kind: "prev" }
  /** Anything else names a step by its id. */
  | { readonly kind: "node" }

/**
 * Whether a placeholder path is a `{{prev…}}` reference: `prev` itself,
 * `prev.…` or `prev[i]…`. A node id that merely begins with "prev" (`preview`,
 * `prev_node`) is a direct node reference, not the previous result.
 */
export function isPrevReference(path: string): boolean {
  return /^prev(?:$|[.[])/.test(path)
}

/** `path` is the text between the braces, trimmed. */
export function readPlaceholder(path: string, functions: Pick<DynamicFunctions, "getFunction">): Placeholder {
  const call = CALL_RE.exec(path)
  const make = call ? functions.getFunction(call[1]!) : undefined
  if (call && make) {
    const params = call[2]!.trim()
    const args = params ? params.split(",").map((param) => param.trim().replace(/^["']|["']$/g, "")) : []
    return { kind: "call", make, args }
  }
  if (path.startsWith("secrets.")) return { kind: "secrets", name: path.slice("secrets.".length) }
  const scope = SCOPE_RE.exec(path)
  if (scope) return { kind: scope[1] as "env" | "variables" | "data", path: scope[2]! }
  return isPrevReference(path) ? { kind: "prev" } : { kind: "node" }
}
