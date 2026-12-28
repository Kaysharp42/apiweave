import {
  ADDRESS_ONLY_NAME,
  hideCredentialShapes,
  isDigitTokenCount,
  isReferenceOnlyValue,
  isSentSensitiveName,
  isTokenCount,
  REF_SPAN_RE,
  runWithReferences,
} from "./credentials"
import { decodeName, hideNamedValues } from "./hide_named_values"

/*
 * A copy of a workflow, or of a part of one, to be read by an AI tool: no
 * credential that a name or a shape gives away, and every `{{…}}` reference and
 * the whole structure kept.
 */

/** Fields that hold code, in which only a quoted value is a value. */
const CODE_FIELDS = new Set(["preRequest", "postResponse", "protoFiles"])
/** Where a bare word after `name:` is no value: a GraphQL alias, or a title such as `Auth: log in`. */
const TYPED_FIELDS = new Set(["query", "label", "name"])
/** Maps whose entries are not judged by their key: it is a variable or a file name. */
const UNNAMED_MAPS = new Set(["extractors", "outputMapping", "protoFiles"])
/** Addresses, although their field names say token and authorization. */
const ADDRESS_FIELDS = new Set(["tokenUrl", "authorizationUrl"])
/** In a JSON Schema these hold a value of the property they are in. */
const SCHEMA_VALUE_KEYS = new Set(["example", "examples", "default", "const", "enum"])
/** User data without a schema: all that is under a credential's name is the credential. */
const DATA_FIELDS = new Set(["variables", "expectedValue"])
/** An authentication scheme: text beside a reference that is no credential. */
const SCHEME_WORD_RE = /^(?:bearer|basic|token|apikey|api-key|digest|jwt|sso|oauth|key)?$/i

/** A string that is one address as a whole. */
const ADDRESS_TEXT_RE = /^\s*(?:[a-z][a-z0-9+.-]*:|\{\{[^{}]*\}\}:?)\/\/[^\r\n]*$/i
// In all four, a `{` is read one way only, or a long run of references backtracks for ever.
/** `//login@`: in an address everything before the `@` is the login, in a text a space or a quote ends it. */
const ADDRESS_LOGIN_RE = new RegExp(`//(?=[^/?#])(${runWithReferences("/?#")})@`, "g")
const TEXT_LOGIN_RE = new RegExp(`//(?=[^/?#\\s"])(${runWithReferences('/?#\\s"')})@`, "g")
/** `?name=value` in a query or a fragment: in an address the value runs to the next parameter. */
const ADDRESS_PARAMETER_RE = new RegExp(`([?&#])([^=&#?\\s"'<>]+)=(?=[^&#])(${runWithReferences("&#")})`, "g")
const TEXT_PARAMETER_RE = new RegExp(`([?&#])([^=&#?\\s"'<>]+)=(?!=)(?=[^&#\\s"'<>\\\\])(${runWithReferences('&#\\s"\'<>\\\\')})`, "g")

/** An address that stops inside `user:password`: the `#` after it was part of the password. */
const OPEN_LOGIN_RE = /\/\/[^/?]*:[^/?]*$/
/** `name=value`, or a word alone, whose name the parameter rules read whole and whose value starts no query. */
const PLAIN_PAIR_RE = /^[^=&#?\s"'<>/;]*(?:=[^?]*)?$/
/** `#`, `&`, `;`, `=` or `?` written percent-encoded: a second layer that the address rules do not open. */
const ENCODED_DELIMITER_RE = /%(?:23|26|3[BDF])/i

/** Whether a fragment reads as the rest of an address does: a route or an anchor, then parameters. */
function splitsSafely(address: string, fragment: string): boolean {
  if (fragment.includes("@") && OPEN_LOGIN_RE.test(address)) return false
  const query = fragment.indexOf("?")
  const route = query >= 0 ? fragment.slice(0, query) : fragment.includes("=") ? "" : fragment
  return !route.includes("=") && !ENCODED_DELIMITER_RE.test(route) &&
    fragment.slice(route.length).replace(/^\?/, "").split(/[&#]/)
      .every((pair) => PLAIN_PAIR_RE.test(pair) && !ENCODED_DELIMITER_RE.test(pair.split("=")[0]!))
}

/** True for references alone, or beside a scheme word, such as `Bearer {{…}}`. */
function isReadable(value: string): boolean {
  const beside = value.replace(REF_SPAN_RE, "")
  return beside !== value && SCHEME_WORD_RE.test(beside.trim())
}

/** Where a value stands. */
interface Place {
  /** The name it is judged by. */
  readonly name: string
  /** The name comes from beside the value, as in a `{key, value}` row, where a count of tokens is text. */
  readonly borrowed: boolean
  readonly inData: boolean
  readonly inCode: boolean
  readonly typed: boolean
  readonly isAddress: boolean
}

type Fields = Record<string, unknown>

const ROOT: Place = { name: "", borrowed: false, inData: false, inCode: false, typed: false, isAddress: false }

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hideInAddresses(text: string, mark: string, isAddress: boolean): string {
  const whole = isAddress || ADDRESS_TEXT_RE.test(text)
  // Outside a `url` field, text after a space is prose and no part of the fragment.
  const hash = whole && (isAddress || !/\s/.test(text.trim())) ? text.indexOf("#") : -1
  const readable = hash < 0 || splitsSafely(text.slice(0, hash), text.slice(hash + 1)) ? text : `${text.slice(0, hash)}#${mark}`
  return readable
    .replace(whole ? ADDRESS_LOGIN_RE : TEXT_LOGIN_RE, (all, login: string) =>
      login === mark || login.split(":").every((part) => part === "" || isReferenceOnlyValue(part)) ? all : `//${mark}@`,
    )
    .replace(whole ? ADDRESS_PARAMETER_RE : TEXT_PARAMETER_RE, (all, separator: string, name: string, value: string) => {
      const plain = decodeName(name)
      const credential = isSentSensitiveName(plain) || ADDRESS_ONLY_NAME.test(plain)
      return !credential || value === mark || isTokenCount(plain, value) || isReadable(value)
        ? all
        : `${separator}${name}=${mark}`
    })
}

/** The `#…` of an address as a copy shows it: read by the address rules, or hidden whole. */
export function hideFragment(address: string, fragment: string, mark: string): string {
  return splitsSafely(address, fragment.slice(1))
    ? hideCredentialShapes(hideInAddresses(fragment, mark, true), mark)
    : `#${mark}`
}

/** A text that is not hidden whole: the credentials inside it are. */
function hideInText(text: string, mark: string, { inCode, typed, isAddress }: Place): string {
  const named = hideNamedValues(hideInAddresses(text, mark, isAddress), {
    mark,
    keeps: isReadable,
    quotedOnly: inCode,
    typed,
  })
  return hideCredentialShapes(named, mark)
}

function isHiddenString(value: string, { name, borrowed }: Place): boolean {
  if (value === "" || !isSentSensitiveName(name)) return false
  // A cookie can carry session material behind a reference.
  if (name === "cookies") return !isReferenceOnlyValue(value)
  return !(borrowed && isDigitTokenCount(name, value)) && !isReadable(value)
}

/** The name that says what `record[key]` is, where that is not the key itself. */
// fallow-ignore-next-line complexity -- one branch for each kind of row that names its value elsewhere; hide_workflow.test.ts covers them.
function borrowedName(record: Fields, key: string, { name }: Place): string | undefined {
  if (SCHEMA_VALUE_KEYS.has(key)) return name
  // An uploaded file's content cannot be judged by reading it.
  if (key === "value" && record["type"] === "base64") return "secret"
  // `{key, value}` and `{name, value}` rows, and `auth.apiKey`, whose own name counts too.
  const row = record["key"] ?? record["name"]
  if (key === "value" && typeof row === "string") {
    if (isSentSensitiveName(name)) return name
    return name === "queryParams" && ADDRESS_ONLY_NAME.test(row) ? "secret" : row
  }
  return checkedName(record, key) ?? typedName(record, key)
}

/** An assertion or a condition compares the value its path names. */
// fallow-ignore-next-line complexity -- guards over untyped fields of an assertion; hide_workflow.test.ts covers them.
function checkedName(record: Fields, key: string): string | undefined {
  const operator = record["operator"]
  if (typeof operator !== "string" || operator === "type" || operator === "count") return undefined
  if (key !== "expectedValue" && key !== "value") return undefined
  if (record["source"] === "cookies") return "cookies"
  const path = record["path"] ?? record["field"]
  return typeof path === "string" && isSentSensitiveName(path) ? path : undefined
}

/** A browser step says in its locator or description that it types or reads a password. */
function typedName(record: Fields, key: string): string | undefined {
  if ((key !== "value" && key !== "text") || !isFields(record["locator"])) return undefined
  // Several words in a checked text are a message of the page, such as "Password is required".
  const checked = key === "text" ? record[key] : undefined
  if (typeof checked === "string" && /\S\s+\S/.test(checked)) return undefined
  return textsIn([record["locator"], record["description"]]).find(isSentSensitiveName)
}

function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value]
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsIn) : []
}

// fallow-ignore-next-line complexity -- every branch is one fact about the place of a value; hide_workflow.test.ts covers them.
function placeOf(record: Fields, key: string, place: Place): Place {
  // A schema says what a value looks like; it is not the value.
  const data = DATA_FIELDS.has(key) && record["operator"] !== "matchesSchema"
  const context = {
    inData: place.inData || data,
    inCode: place.inCode || CODE_FIELDS.has(key),
    typed: place.typed || TYPED_FIELDS.has(key),
    isAddress: /url$/i.test(key),
  }
  if (UNNAMED_MAPS.has(place.name) || ADDRESS_FIELDS.has(key)) return { ...context, name: "", borrowed: false }
  if (place.inData && isSentSensitiveName(place.name)) return place
  const borrowed = borrowedName(record, key, place)
  return { ...context, name: borrowed ?? key, borrowed: borrowed !== undefined }
}

function hide(value: unknown, mark: string, place: Place): unknown {
  if (typeof value === "string") {
    return isHiddenString(value, place) ? mark : hideInText(value, mark, place)
  }
  if (typeof value === "number") {
    return isSentSensitiveName(place.name) && !isTokenCount(place.name, String(value)) ? mark : value
  }
  if (Array.isArray(value)) return value.map((item) => hide(item, mark, place))
  if (!isFields(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, hide(child, mark, placeOf(value, key, place))]),
  )
}

/** `value` with `mark` where a credential was. `key` is the field it is stored under, if it is not a whole workflow. */
export function hideWorkflowCredentials(value: unknown, mark: string, key?: string): unknown {
  return hide(value, mark, key === undefined ? ROOT : placeOf({}, key, ROOT))
}

/**
 * The places of `data` that hold `mark`, as `nodes[0].config.body`: a mark that
 * a reader of a hidden copy sends back would replace the credential it stands for.
 */
export function findMarkedPlaces(data: unknown, mark: string, path = ""): string[] {
  if (typeof data === "string") {
    // An address read back holds the mark percent-encoded.
    const marked = data.includes(mark) || data.toUpperCase().includes(encodeURIComponent(mark))
    return marked ? [path === "" ? "(root)" : path] : []
  }
  if (Array.isArray(data)) return data.flatMap((item, index) => findMarkedPlaces(item, mark, `${path}[${index}]`))
  if (!isFields(data)) return []
  return Object.entries(data).flatMap(([key, value]) => findMarkedPlaces(value, mark, path === "" ? key : `${path}.${key}`))
}
