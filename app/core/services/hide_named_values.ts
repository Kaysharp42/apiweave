import { isTokenCount } from "@shared/credentials/credentials"
import { SECRET_PLACEHOLDER, isSentSensitiveName } from "./secret_utils"

/*
 * Hides, inside the text of a sent body, every value whose name says it is a
 * credential: JSON, form-encoded, multipart, XML and GraphQL, also JSON inside
 * a string or an encoded field. Only the value is replaced, so the rest stays
 * byte for byte and a cut or broken body needs no parse. It reads the text
 * once: after a value it goes on behind it.
 */

/** A value to replace: `text.slice(start, end)`. */
interface Hidden {
  readonly start: number
  readonly end: number
  readonly with: string
}

/** What was looked at: the value to replace, if any, and where to go on. */
interface Found {
  readonly hidden?: Hidden | undefined
  readonly next: number
}

const NAME = /[\w.$%+*[\]-]+/g
const SPACE = /[ \t\r\n]/
const INLINE_SPACE = /[ \t]/
/** Where an unquoted value ends after `=`, and after `:`. */
const FORM_END = /[&\r\n"<]/g
const LITERAL_END = /[,}\])\s"<\\&]/g
/** A value that is a form-encoded JSON or XML text. */
const ENCODED_TEXT = /%(?:7B|5B|3C)/iy
const UNRESOLVED = /^\{\{[^{}]*\}\}$/

export function hideNamedValues(text: string): string {
  return replace(text, findHidden(text, true))
}

/** The value of one form field: hidden whole under a credential's name, else read as a text of its own. */
export function hideFieldValue(name: string, fieldValue: string): string {
  if (!isSentSensitiveName(name) || isTokenCount(name, fieldValue)) return hideNamedValues(fieldValue)
  return isHarmless(fieldValue) ? fieldValue : SECRET_PLACEHOLDER
}

function replace(text: string, hidden: readonly Hidden[]): string {
  let out = ""
  let done = 0
  for (const value of hidden) {
    out += text.slice(done, value.start) + value.with
    done = value.end
  }
  return out + text.slice(done)
}

function findHidden(text: string, decode: boolean): Hidden[] {
  const hidden: Hidden[] = []
  const names = new RegExp(NAME)
  for (let match = names.exec(text); match !== null; match = names.exec(text)) {
    const found = look(text, match.index, match[0], decode)
    if (found === undefined) continue
    if (found.hidden) hidden.push(found.hidden)
    names.lastIndex = Math.max(names.lastIndex, found.next)
  }
  return hidden
}

/** The value `name` stands for, by the shape around it; undefined when there is none to skip. */
function look(text: string, at: number, raw: string, decode: boolean): Found | undefined {
  const end = at + raw.length
  return elementValue(text, at, raw) ?? partValue(text, at, raw) ?? assignedValue(text, end, raw, decode)
}

function decodedName(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "))
  } catch {
    // Not percent-encoded text: compare it as written.
    return raw
  }
}

/** Nothing to hide: empty, a literal that is no credential, or a placeholder nothing filled. */
function isHarmless(value: string): boolean {
  const trimmed = value.trim()
  return trimmed === "" || trimmed === "null" || trimmed === "true" || trimmed === "false" || trimmed === "{}" || trimmed === "[]" ||
    trimmed === SECRET_PLACEHOLDER || UNRESOLVED.test(trimmed)
}

function value(text: string, start: number, end: number, next: number, replacement = SECRET_PLACEHOLDER): Found {
  return isHarmless(text.slice(start, end)) ? { next } : { hidden: { start, end, with: replacement }, next }
}

/** A value written without quotes, or as the text of an element or a part, where a number is a number. */
function textValue(name: string, text: string, start: number, end: number, next: number, replacement?: string): Found {
  return isTokenCount(name, text.slice(start, end)) ? { next } : value(text, start, end, next, replacement)
}

// ── <name …>value</name> ──

function elementValue(text: string, at: number, name: string): Found | undefined {
  let open = at - 1
  if (text[open] === ":") {
    // A namespace prefix, such as <wsse:Password>.
    do open -= 1
    while (at - open < 64 && /[\w.-]/.test(text[open] ?? ""))
  }
  const after = text[at + name.length] ?? ""
  if (text[open] !== "<" || !/[\s/>]/.test(after) || !isSentSensitiveName(name)) return undefined
  // A tag is short. The bound keeps a text full of unclosed ones from being read over and over.
  const inTag = text.slice(at + name.length, at + name.length + 4000).indexOf(">")
  const close = at + name.length + inTag
  if (inTag < 0 || text[close - 1] === "/") return undefined
  const closing = text.indexOf(`</${text.slice(open + 1, at + name.length)}`, close + 1)
  const end = closing < 0 ? text.length : closing
  return textValue(name, text, close + 1, end, end)
}

// ── Content-Disposition: form-data; name="name", a blank line, value ──

function partValue(text: string, at: number, name: string): Found | undefined {
  const after = at + name.length
  if (text[after] !== "\"" || !/\Wname="$/i.test(text.slice(Math.max(0, at - 7), at))) return undefined
  if (!text.slice(Math.max(0, at - 200), at).toLowerCase().includes("content-disposition") || !isSentSensitiveName(name)) return undefined
  // A part's headers are short.
  const blank = /\r?\n\r?\n/.exec(text.slice(after, after + 1000))
  if (blank === null) return undefined
  const start = after + blank.index + blank[0].length
  const boundary = text.indexOf("\n--", start)
  const end = boundary < 0 ? text.length : boundary - (text[boundary - 1] === "\r" ? 1 : 0)
  return textValue(name, text, start, Math.max(start, end), Math.max(start, end))
}

// ── name: value, name=value, "name": value ──

interface Assignment {
  /** The name's closing quote as written, escapes included; empty for a bare name. */
  readonly quote: string
  readonly separator: ":" | "="
  /** Where the value starts. */
  readonly at: number
}

function skip(text: string, at: number, what: RegExp): number {
  while (at < text.length && what.test(text[at]!)) at += 1
  return at
}

function backslashesFrom(text: string, at: number): number {
  let count = 0
  while (text[at + count] === "\\") count += 1
  return count
}

function assignment(text: string, end: number): Assignment | undefined {
  const escapes = backslashesFrom(text, end)
  const mark = text[end + escapes]
  const quote = mark === "\"" || mark === "'" ? text.slice(end, end + escapes + 1) : ""
  const at = skip(text, end + quote.length, SPACE)
  const separator = text[at]
  if (separator !== ":" && separator !== "=") return undefined
  // Not `==`, a comparison or the padding of base64, nor `=>`.
  if (separator === "=" && (text[at + 1] === "=" || text[at + 1] === ">")) return undefined
  // An empty form field ends its line: what follows is the next one.
  return { quote, separator, at: skip(text, at + 1, separator === "=" ? INLINE_SPACE : SPACE) }
}

function assignedValue(text: string, end: number, raw: string, decode: boolean): Found | undefined {
  const found = assignment(text, end)
  if (found === undefined) return undefined
  // `$password: String!` declares a GraphQL variable and holds nothing.
  if (found.quote === "" && raw.startsWith("$")) return undefined
  const name = decodedName(raw)
  if (!isSentSensitiveName(name)) return decode && found.separator === "=" ? encodedValue(text, found.at) : undefined
  return quotedValue(text, found) ?? nestedValue(text, found) ?? bareValue(text, found, name)
}

/** A string in quotes, escaped as deeply as the text it is part of. */
function quotedValue(text: string, { quote: named, at }: Assignment): Found | undefined {
  const escapes = backslashesFrom(text, at)
  const quote = text[at + escapes]
  if (quote !== "\"" && quote !== "'") return undefined
  // In `"Password:",` the quote ends the string the name is in, and no value follows.
  if (named === "" && /[,}\]]/.test(text[at + escapes + 1] ?? "")) return { next: at }
  if (escapes === 0 && text.startsWith("\"\"\"", at)) {
    const close = text.indexOf("\"\"\"", at + 3)
    const end = close < 0 ? text.length : close
    return value(text, at + 3, end, end + 3)
  }
  const start = at + escapes + 1
  for (let close = text.indexOf(quote, start); close >= 0; close = text.indexOf(quote, close + 1)) {
    let run = 0
    while (text[close - 1 - run] === "\\") run += 1
    // At this depth a quote closes after `escapes` backslashes, give or take escaped pairs.
    if (run % (2 * (escapes + 1)) === escapes) return value(text, start, close - escapes, close + 1)
  }
  return value(text, start, text.length, text.length)
}

/** An object or a list under such a name goes whole. */
function nestedValue(text: string, { quote, at }: Assignment): Found | undefined {
  if (text[at] !== "{" && text[at] !== "[") return undefined
  const end = closingBracket(text, at)
  return value(text, at, end, end, `${quote}${SECRET_PLACEHOLDER}${quote}`)
}

/** Just behind the bracket that closes the one at `at`; the end of a text that is cut before it. */
function closingBracket(text: string, at: number): number {
  let depth = 0
  let inString = false
  for (let index = at; index < text.length; index += 1) {
    const character = text[index]!
    if (character === "\\") index += 1
    else if (character === "\"") inString = !inString
    else if (!inString && (character === "{" || character === "[")) depth += 1
    else if (!inString && (character === "}" || character === "]") && --depth === 0) return index + 1
  }
  return text.length
}

function bareValue(text: string, { quote, separator, at }: Assignment, name: string): Found {
  // After `:` a bare word is a type, an alias or an enum. A number, or what a JSON key holds, is a value.
  if (separator === ":" && quote === "" && !/^-?\d/.test(text.slice(at, at + 2))) return { next: at }
  const terminator = new RegExp(separator === "=" ? FORM_END : LITERAL_END)
  terminator.lastIndex = at
  const end = terminator.exec(text)?.index ?? text.length
  return textValue(name, text, at, end, end, separator === ":" ? `${quote}${SECRET_PLACEHOLDER}${quote}` : SECRET_PLACEHOLDER)
}

/** A form field whose value is encoded JSON or XML: read it decoded, and replace in it as written. */
function encodedValue(text: string, at: number): Found | undefined {
  ENCODED_TEXT.lastIndex = at
  if (!ENCODED_TEXT.test(text)) return undefined
  const terminator = new RegExp(FORM_END)
  terminator.lastIndex = at
  const end = terminator.exec(text)?.index ?? text.length
  const { decoded, places } = decodeForm(text.slice(at, end))
  const inner = findHidden(decoded, false).map((found) => ({ ...found, start: places[found.start]!, end: places[found.end]! }))
  const written = text.slice(at, end)
  const replaced = replace(written, inner)
  return replaced === written ? { next: end } : { hidden: { start: at, end, with: replaced }, next: end }
}

/** `encoded` decoded byte by byte, which keeps every name and mark, with the place each character was at. */
function decodeForm(encoded: string): { decoded: string; places: number[] } {
  let decoded = ""
  const places: number[] = []
  for (let at = 0; at < encoded.length; ) {
    places.push(at)
    const byte = encoded[at] === "%" ? /^[0-9a-f]{2}/i.exec(encoded.slice(at + 1, at + 3)) : null
    if (byte) decoded += String.fromCharCode(Number.parseInt(byte[0], 16))
    else decoded += encoded[at] === "+" ? " " : encoded[at]!
    at += byte ? 3 : 1
  }
  places.push(encoded.length)
  return { decoded, places }
}
