/**
 * What `apiweave run` may write to stdout and stderr. A CI system reads its log
 * for commands (`::name::` and `##[` on GitHub Actions, `##vso[` on Azure
 * Pipelines, `##teamcity[`, GitLab's section markers), and much of what is
 * printed was written by the system under test: values, console output, errors,
 * page text, names. So `CliIo` writes only `LogText`, which comes from the
 * `logText` tag or the console report, and `main.ts` puts everything else the
 * process prints (Node's warnings, a library's log) through the same tag.
 *
 * Mask secrets first and make text safe after: a masker cannot find a secret
 * whose characters were already replaced.
 */

declare const safe: unique symbol
export type LogText = string & { readonly [safe]: true }

const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/

/**
 * Controls, direction overrides and whatever else is not drawn: replaced, never
 * removed, so that what stood apart does not join. What words and emoji need
 * stays: joiners, variation selectors, direction marks, tag characters and a
 * leading byte order mark. U+061E and U+2057 go too: .NET's older comparison
 * (NLS) passes over whatever stands before them.
 */
const HIDDEN = /(?![\t\p{Join_Control}\p{Variation_Selector}\u061c\u200e\u200f\u{e0020}-\u{e007f}]|^\ufeff)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u061e\u2057]/gu

/**
 * A parser that compares by culture, as .NET does in the GitHub runner, passes
 * over hundreds of characters, and which ones depends on its version. It does not
 * pass over printable ASCII by itself, so commands are looked for in that alone.
 */
const SKIPPABLE = /[^\t -~]/g

/**
 * Japanese repeat and length marks. NLS reads one as a repeat of the sign before
 * it (`:` and a mark as `::`), so they stay only where the language puts them:
 * after kana or kanji. A run at a time: a lookbehind over marks is quadratic.
 */
const REPEAT_RUN = /[\u3031\u3033\u3035\u309d\u30fc\u30fd\uff70]+/g
const KANA_OR_KANJI = /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fa5\uff66-\uff6f\uff71-\uff9d]/

/** Read anywhere in a line. */
const HASH_COMMAND = /##(?:\[|vso\[|teamcity\[)/i

/** A `#` that a parser may read as next to another one. */
const HASH_PAIR = /#(?=[^\t -~]*#)/g

/** Text from outside as log lines that cannot be commands: each further line starts with `| `, and so does a first one that starts with `::`. */
function logSafe(text: string): string {
  return text
    .split(LINE_BREAK)
    .map((line, index) => {
      const drawn = line
        .replace(HIDDEN, "\uFFFD")
        .replace(REPEAT_RUN, (run, at: number, all: string) => (KANA_OR_KANJI.test(all.charAt(at - 1)) ? run : "\uFFFD".repeat(run.length)))
      const bare = drawn.replace(SKIPPABLE, "")
      const plain = HASH_COMMAND.test(bare) ? drawn.replace(HASH_PAIR, "# ") : drawn
      // GitHub ignores leading spaces, so indentation of ours does not protect a line.
      return index > 0 || /^\s*::/.test(bare) ? `| ${plain}` : plain
    })
    .join("\n")
}

/** `logSafe` on every string of a JSON-shaped value. */
export function logSafeValues<T>(value: T): T {
  if (typeof value === "string") return logSafe(value) as T
  if (Array.isArray(value)) return value.map(logSafeValues) as T
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, logSafeValues(entry)])) as T
}

/** A template whose own text is written as it is and whose values are made safe. */
export function logText(parts: TemplateStringsArray, ...values: readonly (string | number)[]): LogText {
  return parts.reduce((text, part, index) => text + logSafe(String(values[index - 1])) + part) as LogText
}
