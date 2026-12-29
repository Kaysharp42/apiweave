import { SECRET_PLACEHOLDER } from "../services/secret_utils"

/** Values shorter than this are not masked: they would rewrite unrelated status codes, ids and words. */
export const MIN_MASKED_SECRET_LENGTH = 4

/** Characters that take no room, so they are not part of what is read. */
export const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu

/** Lower case, as long as the text it came from, so a place in one is the same place in the other. */
export function foldCase(text: string): string {
  return text.replace(/\u0130/g, "i").toLowerCase().replace(/\u03c2/g, "\u03c3")
}

/**
 * Whether a secret is unlikely to be met by chance in another case or with
 * other spacing: 12 or more characters, or 6 or more that are not all letters.
 * `admin`, `Test`, `1234` and `password` are not.
 */
export function isDistinctiveSecret(value: string): boolean {
  const packed = value.replace(INVISIBLE, "").replace(/\s+/g, "")
  return packed.length >= 12 || (packed.length >= 6 && /[^\p{L}\p{M}]/u.test(packed))
}

/** A base64 run shorter than this could be an ordinary word, so a short secret is not looked for in base64. */
const MIN_BASE64_LENGTH = 12

/** How many times a decoder may run on the output of another decoder. */
const MAX_VIEW_DEPTH = 3

const BASIC_AUTH = /\bBasic\s+([A-Za-z0-9+/]+={0,2})/gi
const DATA_KEYS = new Set(["body", "variables", "extractedVariables"])

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
}

const ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\",
  '"': '"',
  "'": "'",
  "/": "/",
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
}

/** Second byte ranges for the UTF-8 lead bytes that are not the whole [0x80, 0xbf] range. */
const UTF8_SECOND: Readonly<Record<number, readonly [number, number]>> = {
  0xe0: [0xa0, 0xbf],
  0xed: [0x80, 0x9f],
  0xf0: [0x90, 0xbf],
  0xf4: [0x80, 0x8f],
}

/** UTF-8 character length for each first byte, 0 for continuation and invalid bytes. */
const UTF8_SIZE = new Uint8Array(256)
UTF8_SIZE.fill(1, 0, 0x80)
UTF8_SIZE.fill(2, 0xc2, 0xe0)
UTF8_SIZE.fill(3, 0xe0, 0xf0)
UTF8_SIZE.fill(4, 0xf0, 0xf5)

const BACKSLASH_ESCAPE = /\\(?:u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\\"'/nrtbf])/g
const HTML_ENTITY = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/gi
const PERCENT_RUN = /(?:%[0-9a-fA-F]{2})+/g
const PERCENT_OR_PLUS = /(?:%[0-9a-fA-F]{2})+|\+/g

/** Inputs shorter than this are not cached; longer masked inputs are kept per masker, the least recently used dropped first. */
const CACHE_INPUT_MIN_LENGTH = 16 * 1024
/** Limited by total characters, not by count, so that a run with many large variables does not mask each of them again at every step. */
const CACHE_MAX_CHARS = 32 * 1024 * 1024

/** Characters that can be part of an escape after another layer is decoded, as well as form characters. */
const SYNTAX = new Set<number>()
for (const ch of "%\\&+#;abcdefglmnopqrstuxABCDEFGLMNOPQRSTUX") SYNTAX.add(ch.charCodeAt(0))

type Decoded = { readonly text: string; readonly map: readonly number[] }
/** A decoded text and its parent; map holds [decodedStart, decodedEnd, parentStart, parentEnd] per changed chunk. */
type View = { readonly text: string; readonly parent: View | null; readonly map: readonly number[] | null }
type Span = readonly [number, number]
type CharTest = (code: number) => boolean
type DecodeFilter = {
  readonly relevant?: (code: number) => boolean
  readonly codes?: ReadonlySet<number>
  readonly nonAscii?: () => boolean
}

/**
 * Replace every secret with `<SECRET>` in any JSON-shaped value, including
 * numeric secrets in bodies/variables (or everywhere when `data` is set). The
 * executor keeps the real values, so the next node still sends them.
 */
export type SecretMasker = {
  <T>(value: T, data?: boolean): T
  /** Adds one value's forms without rebuilding the rest. */
  add(value: string): void
}

/**
 * Mask every secret as written, decoded (percent/`+`, backslash, HTML entity,
 * YAML quote, mixed and nested to depth 3), in base64, as a `Basic` credential,
 * with LF line endings or whitespace collapsed. A distinctive secret is also
 * found in any case. Overlapping hits merge.
 */
export function createSecretMasker(values: Iterable<string>): SecretMasker {
  const recent = new Map<string, string>()
  let recentChars = 0
  const rawValues = new Set<string>()
  const secrets: string[] = []
  const secretSet = new Set<string>()
  const forms: string[] = []
  const formSet = new Set<string>()
  const folded = new Set<string>()
  const formCodes = new Set<number>()
  const numbers = new Set<number>()
  let hasSpace = false
  let hasHigh = false
  let shortestForm = Infinity

  const addForm = (text: string): void => {
    if (formSet.has(text)) return
    formSet.add(text)
    forms.push(text)
    if (text.length < shortestForm) shortestForm = text.length
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      formCodes.add(code)
      if (code >= 128) hasHigh = true
    }
  }

  const addAnyCase = (text: string): void => {
    if (!isDistinctiveSecret(text)) return
    folded.add(foldCase(text))
    // A decoded byte of either case can be part of a match.
    for (const form of [foldCase(text), text.toUpperCase()]) for (let i = 0; i < form.length; i++) formCodes.add(form.charCodeAt(i))
  }

  // A decoded byte matters when a form needs it, or when it can start a later escape.
  const relevant = (code: number): boolean => formCodes.has(code) || SYNTAX.has(code)
  const filter: DecodeFilter = { relevant, codes: formCodes, nonAscii: () => hasHigh }

  const addValue = (value: string): void => {
    if (rawValues.has(value)) return
    rawValues.add(value)
    recent.clear()
    recentChars = 0
    for (const text of textsOf(value)) {
      if (text.length < MIN_MASKED_SECRET_LENGTH || secretSet.has(text)) continue
      secretSet.add(text)
      secrets.push(text)
      if (text.includes(" ")) hasSpace = true
      addForm(text)
      addAnyCase(text)
      for (const form of base64Forms(text)) addForm(form)
      if (/^-?\d+(\.\d+)?$/.test(text) && String(Number(text)).length >= MIN_MASKED_SECRET_LENGTH) numbers.add(Number(text))
    }
  }
  for (const value of values) addValue(value)

  const maskText = (input: string): string => {
    if (formSet.size === 0 || input.length < shortestForm) return input
    const text = input.replace(BASIC_AUTH, (all, credential: string) => {
      const decoded = Buffer.from(credential, "base64").toString("utf8")
      return secrets.some((secret) => decoded.includes(secret)) ? `Basic ${SECRET_PLACEHOLDER}` : all
    })
    const spans = placeholderSpans(text)
    const intervals: Array<[number, number]> = []
    const views = buildViews(text, hasSpace, filter)
    for (const view of views) addMatches(view, forms, spans, intervals)
    addAnyCaseMatches(views, folded, spans, intervals)
    if (intervals.length === 0) return text
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let masked = ""
    let kept = 0
    let start = -1
    let end = -1
    for (const [from, to] of intervals) {
      if (start !== -1 && from < end) {
        end = Math.max(end, to)
        continue
      }
      if (start !== -1) {
        masked += text.slice(kept, start) + SECRET_PLACEHOLDER
        kept = end
      }
      start = from
      end = to
    }
    return `${masked}${text.slice(kept, start)}${SECRET_PLACEHOLDER}${text.slice(end)}`
  }

  // Reuse a run's masker on the same large body or variable without keeping the cache beyond this masker.
  const maskString = (input: string): string => {
    if (input.length < shortestForm) return input
    if (input.length < CACHE_INPUT_MIN_LENGTH) return maskText(input)
    const known = recent.get(input)
    if (known !== undefined) {
      recent.delete(input)
      recent.set(input, known)
      return known
    }
    const masked = maskText(input)
    recent.set(input, masked)
    recentChars += input.length
    for (const oldest of recent.keys()) {
      if (recentChars <= CACHE_MAX_CHARS) break
      recent.delete(oldest)
      recentChars -= oldest.length
    }
    return masked
  }

  const mask = (value: unknown, data: boolean, under = ""): unknown => {
    if (typeof value === "string") return maskString(value)
    if (typeof value === "number") return data && numbers.has(value) ? SECRET_PLACEHOLDER : value
    if (Array.isArray(value)) return value.map((entry) => mask(entry, data))
    if (value === null || typeof value !== "object") return value
    const names = new Map<string, number>()
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [freeName(maskString(key), names), mask(entry, data || holdsData(key, under), key)]),
    )
  }
  const masker = (<T>(value: T, data = false): T => mask(value, data) as T) as SecretMasker
  masker.add = addValue
  return masker
}

/** Whether the numbers below `key` are data. `request.body` is what a step sent, as text or form fields: its numbers are file sizes. */
export function holdsData(key: string, under: string): boolean {
  return DATA_KEYS.has(key) && !(under === "request" && key === "body")
}

/**
 * Keys that differ only in a secret mask to one name: number the later ones, so no value is lost.
 * `taken` keeps the last number of each name: counted from 2 each time, many such names take
 * quadratic time.
 */
export function freeName(name: string, taken: Map<string, number>): string {
  let count = taken.get(name)
  if (count === undefined) {
    taken.set(name, 1)
    return name
  }
  let free: string
  do free = `${name} ${++count}`
  while (taken.has(free))
  taken.set(name, count).set(free, 1)
  return free
}

function textsOf(value: string): string[] {
  // A lone surrogate is sent, and so echoed, as U+FFFD.
  const sent = Buffer.from(value, "utf8").toString("utf8")
  return [sent, sent.replace(/\r\n?/g, "\n"), sent.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim()]
}

/** Base64 characters a secret always produces, for each of the three alignments. */
function base64Forms(secret: string): string[] {
  const bytes = Buffer.from(secret, "utf8")
  const forms: string[] = []
  for (let align = 0; align < 3; align++) {
    const encoded = Buffer.concat([Buffer.alloc(align), bytes]).toString("base64")
    const form = encoded.slice(Math.ceil((align * 8) / 6), Math.floor(((align + bytes.length) * 8) / 6))
    if (form.length >= MIN_BASE64_LENGTH) forms.push(form, form.replace(/\+/g, "-").replace(/\//g, "_"))
  }
  return forms
}

function placeholderSpans(text: string): Span[] {
  const spans: Span[] = []
  for (let at = text.indexOf(SECRET_PLACEHOLDER); at !== -1; at = text.indexOf(SECRET_PLACEHOLDER, at + SECRET_PLACEHOLDER.length)) {
    spans.push([at, at + SECRET_PLACEHOLDER.length])
  }
  return spans
}

/** ASCII presence mask plus a set for non-ASCII code units. */
function charTest(text: string): CharTest {
  const present = new Uint32Array(4)
  const high = new Set<number>()
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 128) present[code >> 5]! |= 1 << (code & 31)
    else high.add(code)
  }
  return (code) => (code < 128 ? (present[code >> 5]! & (1 << (code & 31))) !== 0 : high.has(code))
}

/** A form can only match this view when it is no longer than the text and every character it needs occurs. */
function formPossible(form: string, text: string, present: CharTest): boolean {
  if (form.length > text.length) return false
  for (let i = 0; i < form.length; i++) if (!present(form.charCodeAt(i))) return false
  return true
}

/** Binary search the sorted placeholder spans for one containing the whole interval. */
function insidePlaceholder(spans: readonly Span[], start: number, end: number): boolean {
  let low = 0
  let high = spans.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (spans[mid]![0] <= start) low = mid + 1
    else high = mid
  }
  if (low === 0) return false
  const [spanStart, spanEnd] = spans[low - 1]!
  return start >= spanStart && end <= spanEnd
}

function addInterval(view: View, from: number, to: number, spans: readonly Span[], intervals: Array<[number, number]>): void {
  const start = originalOffset(view, from)
  const end = originalOffset(view, to)
  if (!insidePlaceholder(spans, start, end)) intervals.push([start, end])
}

/** One forward pass for this form; overlapping occurrences merge into the interval they cover. */
function addFormMatches(view: View, form: string, spans: readonly Span[], intervals: Array<[number, number]>): void {
  const text = view.text
  let hit = text.indexOf(form)
  while (hit !== -1) {
    let end = hit + form.length
    let next = text.indexOf(form, hit + 1)
    while (next !== -1 && next < end) {
      end = Math.max(end, next + form.length)
      next = text.indexOf(form, next + 1)
    }
    addInterval(view, hit, end, spans, intervals)
    hit = next
  }
}

function addMatches(view: View, forms: readonly string[], spans: readonly Span[], intervals: Array<[number, number]>): void {
  const present = charTest(view.text)
  const candidates = forms.filter((form) => formPossible(form, view.text, present))
  for (const form of candidates) addFormMatches(view, form, spans, intervals)
}

/** The same, for the values that are found in any case. */
function addAnyCaseMatches(views: readonly View[], folded: ReadonlySet<string>, spans: readonly Span[], intervals: Array<[number, number]>): void {
  if (folded.size === 0) return
  for (const view of views) addMatches({ ...view, text: foldCase(view.text) }, [...folded], spans, intervals)
}

/** Map an offset in a decoded view back through each parent map to the original text. */
function originalOffset(view: View, offset: number): number {
  let at = offset
  for (let node: View | null = view; node !== null && node.map !== null; node = node.parent) at = mapOffset(node.map, at)
  return at
}

/** Binary search the changed chunks for the offset; inside one, interpolate to its parent offsets. */
function mapOffset(changes: readonly number[], offset: number): number {
  let low = 0
  let high = changes.length / 4
  while (low < high) {
    const mid = (low + high) >> 1
    if (changes[mid * 4]! <= offset) low = mid + 1
    else high = mid
  }
  if (low === 0) return offset
  const i = (low - 1) * 4
  const outStart = changes[i]!
  const outEnd = changes[i + 1]!
  const inStart = changes[i + 2]!
  const inEnd = changes[i + 3]!
  if (offset >= outEnd) return offset + inEnd - outEnd
  return offset === outStart ? inStart : Math.min(inEnd, inStart + offset - outStart)
}

/** Whether the percent escape at `at` decodes to an ASCII byte a form or later escape can use. */
function percentByteRelevant(text: string, at: number, filter: DecodeFilter): boolean {
  const high = hexValue(text.charCodeAt(at + 1))
  const low = hexValue(text.charCodeAt(at + 2))
  if (high < 0 || low < 0) return false
  const byte = (high << 4) | low
  return byte < 0x80 && filter.relevant?.(byte) === true
}

function mayPercent(text: string, filter: DecodeFilter): boolean {
  if (!text.includes("%")) return false
  if (filter.codes === undefined || filter.nonAscii?.() === true) return true
  for (let at = text.indexOf("%"); at !== -1; at = text.indexOf("%", at + 1)) {
    if (percentByteRelevant(text, at, filter)) return true
  }
  return false
}

/** Decode the escapes this view contains, skipping percent decoding when no decoded byte can matter. */
function nextViews(view: View, hasSpace: boolean, filter: DecodeFilter): View[] {
  const body = view.text
  const decoded: Array<Decoded | null> = []
  if (body.includes("%") && mayPercent(body, filter)) decoded.push(decodePercent(body, false))
  if (hasSpace && body.includes("+")) decoded.push(decodePercent(body, true))
  if (body.includes("\\")) decoded.push(decodeRegex(body, BACKSLASH_ESCAPE, backslashText))
  if (body.includes("&")) decoded.push(decodeRegex(body, HTML_ENTITY, entityText))
  if (body.includes("''")) decoded.push(decodePairs(body, "''", "'"))
  return decoded.flatMap((entry) => (entry === null ? [] : [{ text: entry.text, parent: view, map: entry.map }]))
}

/** With `atCut`, each decoded text is also tried without its unfinished escape: half of one must not join a real character of the next layer. */
function buildViews(text: string, hasSpace: boolean, filter: DecodeFilter, atCut = false): View[] {
  const root: View = { text, parent: null, map: null }
  const views = [root]
  const seen = new Set([text])
  let frontier = [root]
  for (let depth = 0; depth < MAX_VIEW_DEPTH && frontier.length > 0; depth++) {
    const next: View[] = []
    for (const view of frontier) {
      const children = nextViews(view, hasSpace, filter)
      if (atCut) children.push(...children.map((child) => ({ ...child, text: stripIncompleteEscape(child.text) })))
      for (const child of children) {
        if (seen.has(child.text)) continue
        seen.add(child.text)
        views.push(child)
        next.push(child)
      }
    }
    frontier = next
  }
  return views
}

/** Build a view from emitted edits; map stores [outStart, outEnd, inStart, inEnd] for each edit. */
function decodeEdits(input: string, scan: (emit: (start: number, end: number, text: string) => void) => void): Decoded | null {
  const parts: string[] = []
  const map: number[] = []
  let copied = 0
  let outLength = 0
  const emit = (start: number, end: number, text: string): void => {
    if (start > copied) parts.push(input.slice(copied, start))
    map.push(outLength + start - copied, outLength + start - copied + text.length, start, end)
    parts.push(text)
    outLength += start - copied + text.length
    copied = end
  }
  scan(emit)
  if (map.length === 0) return null
  if (copied < input.length) parts.push(input.slice(copied))
  return { text: parts.join(""), map }
}

function eachMatch(input: string, pattern: RegExp, run: (match: RegExpExecArray) => void): void {
  pattern.lastIndex = 0
  for (let match = pattern.exec(input); match !== null; match = pattern.exec(input)) run(match)
}

function decodePairs(input: string, token: string, replacement: string): Decoded | null {
  return decodeEdits(input, (emit) => {
    for (let at = input.indexOf(token); at !== -1; at = input.indexOf(token, at + token.length)) {
      emit(at, at + token.length, replacement)
    }
  })
}

function decodeRegex(input: string, pattern: RegExp, decode: (match: RegExpExecArray) => string | null): Decoded | null {
  return decodeEdits(input, (emit) =>
    eachMatch(input, pattern, (match) => {
      const text = decode(match)
      if (text !== null && text !== match[0]) emit(match.index, match.index + match[0].length, text)
    }),
  )
}

/** Decode one percent-encoded UTF-8 character, or leave an invalid sequence alone. */
function percentCharacter(run: string, at: number): { text: string; length: number } | null {
  const size = UTF8_SIZE[Number.parseInt(run.slice(at + 1, at + 3), 16)]!
  if (size === 0 || at + size * 3 > run.length) return null
  try {
    return { text: decodeURIComponent(run.slice(at, at + size * 3)), length: size * 3 }
  } catch {
    return null
  }
}

function decodePercent(input: string, plusAsSpace: boolean): Decoded | null {
  const pattern = plusAsSpace ? PERCENT_OR_PLUS : PERCENT_RUN
  return decodeEdits(input, (emit) => {
    eachMatch(input, pattern, (match) => {
      if (match[0] === "+") {
        emit(match.index, match.index + 1, " ")
        return
      }
      const run = match[0]
      for (let i = 0; i < run.length; ) {
        const hit = percentCharacter(run, i)
        if (hit === null) i += 3
        else {
          emit(match.index + i, match.index + i + hit.length, hit.text)
          i += hit.length
        }
      }
    })
  })
}

function backslashText(match: RegExpExecArray): string {
  const escape = match[0].slice(1)
  return match[0].length === 2 ? ESCAPES[escape]! : String.fromCharCode(Number.parseInt(escape.slice(1), 16))
}

function entityText(match: RegExpExecArray): string | null {
  if (match[3] !== undefined) return ENTITIES[match[3].toLowerCase()]!
  const point = match[1] !== undefined ? Number(match[1]) : Number.parseInt(match[2]!, 16)
  return point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : null
}

/**
 * Drop an incomplete escape at the end of a truncated text. A complete secret
 * left at the cut is for the masker; a prefix of 4+ decoded characters of one
 * is cut at its original offset.
 */
export function withoutCutSecret(text: string, values: Iterable<string>): string {
  const secrets = [...new Set([...values].flatMap(textsOf))].filter((text) => text.length >= MIN_MASKED_SECRET_LENGTH)
  if (secrets.length === 0 || text.length === 0) return text
  const forms = [...new Set(secrets.flatMap((secret) => [secret, ...base64Forms(secret)]))]
  const maxLength = Math.max(...forms.map((form) => form.length))
  const trimmed = stripIncompleteEscape(text)
  const tailStart = Math.max(0, trimmed.length - Math.max(64, maxLength * 32))
  const views = buildViews(trimmed.slice(tailStart), forms.some((form) => form.includes(" ")), {}, true)
  const anyCase = secrets.filter(isDistinctiveSecret).map(foldCase)
  const foldedViews = views.map((view) => ({ ...view, text: foldCase(view.text) }))
  let cut = suffixCut(foldedViews, anyCase, tailStart, suffixCut(views, forms, tailStart, trimmed.length))
  if (cut > 0 && cut < trimmed.length) {
    const intervals: Array<[number, number]> = []
    for (const view of views) addMatches(view, forms, [], intervals)
    for (const view of foldedViews) addMatches(view, anyCase, [], intervals)
    cut = backOffInsideSecrets(cut, tailStart, intervals)
  }
  return trimmed.slice(0, cut)
}

/** Earliest cut where a view ends in 4+ characters of a form prefix, including a whole form. */
function suffixCut(views: readonly View[], forms: readonly string[], tailStart: number, initial: number): number {
  let cut = initial
  for (const view of views) {
    const checks = [view.text]
    const withoutEscape = stripIncompleteEscape(view.text)
    if (withoutEscape !== view.text) checks.push(withoutEscape)
    for (const check of checks) {
      const at = viewPrefixCut(view, check, forms, tailStart)
      if (at < cut) cut = at
    }
  }
  return cut
}

function viewPrefixCut(view: View, check: string, forms: readonly string[], tailStart: number): number {
  let cut = Infinity
  for (const form of forms) {
    const match = longestPrefixSuffix(check, form)
    if (match < MIN_MASKED_SECRET_LENGTH) continue
    const at = tailStart + originalOffset(view, check.length - match)
    if (at < cut) cut = at
  }
  return cut
}

/** Move a cut back while it lands strictly inside any complete secret occurrence. */
function backOffInsideSecrets(cut: number, offset: number, intervals: readonly [number, number][]): number {
  let current = cut
  for (;;) {
    let earliest = current
    for (const [from, to] of intervals) {
      const start = offset + from
      if (start < earliest && current < offset + to) earliest = start
    }
    if (earliest === current) return current
    current = earliest
  }
}

function prefixFunction(form: string, size: number): Int32Array {
  const pi = new Int32Array(size)
  for (let i = 1, j = 0; i < size; i++) {
    while (j > 0 && form[i] !== form[j]) j = pi[j - 1]!
    if (form[i] === form[j]) j++
    pi[i] = j
  }
  return pi
}

/** Longest prefix of `form` (including a whole form) that is a suffix of `text`. */
function longestPrefixSuffix(text: string, form: string): number {
  const size = Math.min(form.length, text.length)
  if (size < MIN_MASKED_SECRET_LENGTH) return 0
  // Most forms are nowhere in the text: their first characters alone say so.
  if (!text.includes(form.slice(0, MIN_MASKED_SECRET_LENGTH), text.length - size)) return 0
  const pi = prefixFunction(form, size)
  let matched = 0
  for (let i = text.length - size; i < text.length; i++) {
    if (matched === size) matched = pi[matched - 1]!
    while (matched > 0 && text[i] !== form[matched]) matched = pi[matched - 1]!
    if (text[i] === form[matched]) matched++
  }
  return matched
}

/** Drop an incomplete percent, backslash, HTML-entity or YAML-quote escape at the end. */
function stripIncompleteEscape(text: string): string {
  return text.slice(0, Math.min(trimPercent(text), trimBackslash(text), trimHtml(text), trimQuote(text)))
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 65 && code <= 70) return code - 55
  if (code >= 97 && code <= 102) return code - 87
  return -1
}

function partialPercentEnd(text: string): number {
  const end = text.length
  if (end > 0 && text.charCodeAt(end - 1) === 37) return end - 1
  if (end >= 2 && text.charCodeAt(end - 2) === 37 && hexValue(text.charCodeAt(end - 1)) >= 0) return end - 2
  return -1
}

function trailingPercentBytes(text: string, end: number): number[] {
  const bytes: number[] = []
  while (bytes.length < 4 && end >= (bytes.length + 1) * 3) {
    const at = end - (bytes.length + 1) * 3
    if (text.charCodeAt(at) !== 37) break
    const high = hexValue(text.charCodeAt(at + 1))
    const low = hexValue(text.charCodeAt(at + 2))
    if (high < 0 || low < 0) break
    bytes.unshift((high << 4) | low)
  }
  return bytes
}

function isContinuation(byte: number): boolean {
  return byte >= 0x80 && byte <= 0xbf
}

function validUtf8Second(first: number, second: number): boolean {
  const range = UTF8_SECOND[first]
  if (range === undefined) return isContinuation(second)
  return second >= range[0] && second <= range[1]
}

function validUtf8Tail(bytes: readonly number[], lead: number, first: number): boolean {
  if (lead + 1 < bytes.length && !validUtf8Second(first, bytes[lead + 1]!)) return false
  for (let i = lead + 2; i < bytes.length; i++) if (!isContinuation(bytes[i]!)) return false
  return true
}

function incompleteUtf8Start(bytes: readonly number[]): number {
  let lead = bytes.length - 1
  while (lead >= 0 && isContinuation(bytes[lead]!)) lead--
  if (lead < 0) return -1
  const first = bytes[lead]!
  const expected = UTF8_SIZE[first]!
  if (expected === 0 || bytes.length - lead >= expected) return -1
  return validUtf8Tail(bytes, lead, first) ? lead : -1
}

/** Trim a partial percent escape, including the start of an incomplete UTF-8 percent sequence. */
function trimPercent(text: string): number {
  const partial = partialPercentEnd(text)
  const cursor = partial >= 0 ? partial : text.length
  const bytes = trailingPercentBytes(text, cursor)
  const lead = incompleteUtf8Start(bytes)
  if (lead >= 0) return cursor - (bytes.length - lead) * 3
  return partial >= 0 ? partial : cursor
}

function partialEscapePlace(text: string, letter: string, maxDigits: number): number {
  let at = text.length
  let digits = 0
  while (digits <= maxDigits && at > 0 && hexValue(text.charCodeAt(at - 1)) >= 0) {
    at--
    digits++
  }
  if (digits > maxDigits || at === 0 || text.charCodeAt(at - 1) !== letter.charCodeAt(0)) return -1
  return at - 2
}

function backslashRun(text: string, end: number): number {
  let start = end
  while (start > 0 && text.charCodeAt(start - 1) === 92) start--
  return end - start
}

function trimBackslash(text: string): number {
  for (const [letter, maxDigits] of [["u", 3], ["x", 1]] as const) {
    const slash = partialEscapePlace(text, letter, maxDigits)
    if (slash >= 0 && backslashRun(text, slash + 1) % 2 === 1) return slash
  }
  return backslashRun(text, text.length) % 2 === 1 ? text.length - 1 : text.length
}

function trimHtmlNumber(text: string, amp: number, rest: string): number {
  if (rest.length === 1) return amp
  const hex = rest[1] === "x" || rest[1] === "X"
  const digits = rest.slice(hex ? 2 : 1)
  if (digits === "") return amp
  if (!(hex ? /^[0-9a-fA-F]+$/ : /^\d+$/).test(digits)) return text.length
  return Number.parseInt(digits, hex ? 16 : 10) <= 0x10ffff ? amp : text.length
}

function trimHtml(text: string): number {
  const end = text.length
  const amp = text.lastIndexOf("&", end - 1)
  if (amp < 0) return end
  const rest = text.slice(amp + 1)
  if (rest === "") return amp
  if (rest[0] === "#") return trimHtmlNumber(text, amp, rest)
  const lower = rest.toLowerCase()
  return lower.length <= 5 && Object.keys(ENTITIES).some((name) => name.startsWith(lower)) ? amp : end
}

function trimQuote(text: string): number {
  let start = text.length
  while (start > 0 && text.charCodeAt(start - 1) === 39) start--
  return (text.length - start) % 2 === 1 ? text.length - 1 : text.length
}
