import { DYNAMIC_FUNCTION_NAMES } from "@shared/constants/dynamicFunctions"
import type { ImportReference } from "@shared/types/ImportReference"
import { findPlaceholders, readPlaceholder } from "../runner/placeholders"

/*
 * A file from elsewhere (HAR, OpenAPI, WSDL, Postman) takes over none of the
 * person's own values unless they name them. Whatever a run could fill from what
 * it holds is written as `[not imported: …]`, which nothing fills: a secret, an
 * environment value, a variable, the data row, and the answer of a step, for
 * which a bare `{{name}}` is enough. Only a function makes its own value.
 */

type Place = ImportReference["places"][number]

/** The fields of a request that a run fills, and what each is called on screen. */
const PLACES: Readonly<Record<string, Place>> = {
  url: "address",
  pathVariables: "address",
  headers: "headers",
  auth: "headers",
  queryParams: "query",
  cookies: "cookies",
  body: "body",
  soap: "body",
  graphql: "body",
  urlEncodedEntries: "body",
  formDataEntries: "body",
}

/** More layers than anything decodes; it bounds the work a file of nested escapes can cause. */
const MAX_ENCODINGS = 5

/** `\u007b` in JSON and `%7B` in an address. The lookbehind takes a run of backslashes once. */
const ENCODED_RE = /(?<!\\)\\+u([0-9a-fA-F]{4})|%([0-9a-fA-F]{2})/g

/** Which names are functions is all that telling a reference apart needs. */
const FUNCTIONS = { getFunction: (name: string) => (DYNAMIC_FUNCTION_NAMES.has(name) ? () => "" : undefined) }

/** The reference as `keep` names it, when a run could fill it from what the person holds. */
export function ownReference(inner: string): string | undefined {
  const path = inner.trim()
  return path === "" || readPlaceholder(path, FUNCTIONS).kind === "call" ? undefined : path
}

/**
 * A reference that says by itself that it reads a value or an answer. In a
 * Postman file every other name is one of Postman's variables, which the
 * converter maps to the file's own.
 */
export function scopedReference(inner: string): boolean {
  const path = inner.trim()
  const { kind } = readPlaceholder(path, FUNCTIONS)
  return kind === "node" ? /^[^.]+\.response(?:$|[.[])/.test(path) : kind !== "call"
}

/** A text as some layers of decoding leave it, and where each of its characters began in the original. */
interface View {
  readonly text: string
  /** Absent for the original; else one entry for each character and one for the end. */
  readonly at?: Int32Array
}

function decodeOnce({ text, at }: View): View | undefined {
  const parts: string[] = []
  const starts: number[] = []
  let done = 0
  const keep = (end: number): void => {
    for (let index = done; index < end; index++) starts.push(at?.[index] ?? index)
    parts.push(text.slice(done, end))
  }
  for (const match of text.matchAll(ENCODED_RE)) {
    keep(match.index)
    parts.push(String.fromCharCode(parseInt(match[1] ?? match[2]!, 16)))
    starts.push(at?.[match.index] ?? match.index)
    done = match.index + match[0].length
  }
  if (done === 0) return undefined
  keep(text.length)
  starts.push(at?.[text.length] ?? text.length)
  return { text: parts.join(""), at: Int32Array.from(starts) }
}

/** A name as it reads with every layer of its own decoded: what the dialog shows and `keep` names. */
function decodedName(inner: string): string {
  let view: View = { text: inner }
  for (let layer = 0; layer < MAX_ENCODINGS; layer++) view = decodeOnce(view) ?? view
  return view.text
}

/** `text` with the references that `view` shows replaced, `undefined` when it shows none to replace. */
function replaceSeen(text: string, view: View, stays: (reference: string) => boolean): string | undefined {
  let result = ""
  let done = 0
  for (const found of findPlaceholders(view.text)) {
    const reference = ownReference(decodedName(found[1]!))
    if (reference === undefined || stays(reference)) continue
    const end = found.index + found[0].length
    // No braces in the marker, or it could be read as a reference itself; nothing that would end or break a JSON string.
    result += `${text.slice(done, view.at?.[found.index] ?? found.index)}[not imported: ${reference.replace(/[{}"\\\p{Cc}]/gu, "")}]`
    done = view.at?.[end] ?? end
  }
  return done > 0 ? result + text.slice(done) : undefined
}

/** `text` with the references of the least decoded layer that has any replaced, and every other character as it was. */
function replaceShallowest(text: string, stays: (reference: string) => boolean): string {
  let view: View | undefined = { text }
  for (let layer = 0; view !== undefined && layer <= MAX_ENCODINGS; layer++) {
    const replaced = replaceSeen(text, view, stays)
    if (replaced !== undefined) return replaced
    view = decodeOnce(view)
  }
  return text
}

function withoutReferences(text: string, stays: (reference: string) => boolean): string {
  let current = text
  // Again until nothing changes: what was replaced may have stood inside another.
  for (;;) {
    const next = replaceShallowest(current, stays)
    if (next === current) return current
    current = next
  }
}

/** `value` with every string in it mapped, and the keys of its objects by `ofKey`. */
export function mapStrings(value: unknown, map: (text: string) => string, ofKey: (key: string) => string = (key) => key): unknown {
  if (typeof value === "string") return map(value)
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map, ofKey))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [ofKey(key), mapStrings(item, map, ofKey)]))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/*
 * The scheme and the server part of an address, when nothing that changes a request later stands in
 * them. A run writes `{{…}}` and `{name}` into an address before it asks the server, and what it
 * writes may hold `@`, `/` or `#`. A reference that is not kept is replaced where it is written, also
 * in its encoded forms (`%7B`, `\\u007b`), and that may take away the end of the server part. So none of
 * them may stand before that end or in it: `/`, `?`, `#`, or a `\` that does not begin an encoded form.
 */
const SERVER_RE = /^https?:\/\/[^/\\?#{%]+(?=$|[/?#]|\\(?!\\*u[0-9a-fA-F]{4}))/

/** The server an address is sent to, `undefined` when the file does not settle it. */
function hostOf(url: unknown): string | undefined {
  const server = SERVER_RE.exec(String(url))?.[0]
  if (server === undefined) return undefined
  try {
    const { host } = new URL(server)
    return host === "" || /[{}%]/.test(host) ? undefined : host
  } catch {
    return undefined
  }
}

function oauth2Of(config: Record<string, unknown>): Record<string, unknown> | undefined {
  const auth = config["auth"]
  return isRecord(auth) && isRecord(auth["oauth2"]) ? auth["oauth2"] : undefined
}

/**
 * The servers an OAuth 2.0 field is sent to: the client secret and the address to
 * the token server, the sign-in address to the authorization server, the stored
 * token to the request's server, and the rest to whichever of the first two asks.
 */
function oauth2Hosts(field: string, sent: Record<string, unknown>): readonly (string | undefined)[] {
  const oauth2 = oauth2Of(sent) ?? {}
  if (field === "tokenSecret") return [hostOf(sent["url"])]
  const token = hostOf(oauth2["tokenUrl"])
  if (field === "tokenUrl" || field === "clientSecret" || !oauth2["authorizationUrl"]) return [token]
  const signIn = hostOf(oauth2["authorizationUrl"])
  return field === "authorizationUrl" ? [signIn] : [token, signIn]
}

export interface RequestOrigin {
  /** The start of the address that the person typed, not the file. */
  readonly typedUrl?: string | undefined
  /** Whether the file defines itself what a reference reads, or the importer wrote it. */
  readonly files?: (reference: string) => boolean
  /** The request with the file's own values filled in, from which to read where it is sent. */
  readonly sent?: object
  /** Tells apart the requests that are counted, when one is passed twice. */
  readonly id?: unknown
}

interface Asked {
  readonly places: Set<Place>
  readonly requests: Set<unknown>
  readonly hosts: Set<string>
  readonly unknownServer: Set<unknown>
}

/** A value of a request without what was not kept; `hosts` are the servers the value is sent to. */
type Clean = (place: Place, value: unknown, hosts?: readonly (string | undefined)[]) => unknown

/** The start of the address that the person typed stays as it is. */
function cleanAddress(url: string, typedUrl: string | undefined, clean: Clean): string {
  const typed = typedUrl !== undefined && url.startsWith(typedUrl) ? typedUrl : ""
  return typed + String(clean("address", url.slice(typed.length)))
}

/** Each OAuth 2.0 field goes to its own server. */
function cleanOAuth2(oauth2: Record<string, unknown>, sent: Record<string, unknown>, clean: Clean): Record<string, unknown> {
  return Object.fromEntries(Object.entries(oauth2).map(([field, text]) => [field, clean("headers", text, oauth2Hosts(field, sent))]))
}

/** One field of a request's configuration, without what was not kept. */
function cleanField(key: string, value: unknown, sent: Record<string, unknown>, typedUrl: string | undefined, clean: Clean): unknown {
  const place = PLACES[key]
  if (place === undefined) return value
  if (key === "url" && typeof value === "string") return cleanAddress(value, typedUrl, clean)
  if (key === "auth" && isRecord(value) && isRecord(value["oauth2"])) return { ...value, oauth2: cleanOAuth2(value["oauth2"], sent, clean) }
  return clean(place, value)
}

/** One import: what to keep, and what was asked for. `keep` holds names such as `secrets.API_TOKEN`. */
export function importGuard(keep: readonly string[] = []) {
  const kept = new Set(keep)
  const found = new Map<string, Asked>()

  /** Notes that a request asks for `reference`, and says whether it stays. */
  function ask(reference: string, place: Place, id: unknown, hosts: readonly (string | undefined)[]): boolean {
    const entry = found.get(reference) ?? { places: new Set<Place>(), requests: new Set(), hosts: new Set<string>(), unknownServer: new Set() }
    found.set(reference, entry)
    entry.places.add(place)
    entry.requests.add(id)
    for (const name of hosts) {
      if (name === undefined) entry.unknownServer.add(id)
      else entry.hosts.add(name)
    }
    return kept.has(reference)
  }

  function request<T extends object>(config: T, from: RequestOrigin = {}): T {
    const id = from.id ?? Symbol()
    const sent = (from.sent ?? config) as Record<string, unknown>
    const host = hostOf(sent["url"])
    const clean: Clean = (place, value, hosts = [host]) => {
      const strip = (text: string): string =>
        withoutReferences(text, (reference) => from.files?.(reference) === true || ask(reference, place, id, hosts))
      // Keys too: a `name=value` list is split apart again later.
      return mapStrings(value, strip, strip)
    }
    const fields = Object.entries(config as Record<string, unknown>).map(([key, value]) => [key, cleanField(key, value, sent, from.typedUrl, clean)])
    return Object.fromEntries(fields) as T
  }

  return {
    request,
    references: (): ImportReference[] =>
      [...found]
        .map(([reference, { places, requests, hosts, unknownServer }]) => ({
          reference,
          places: [...places],
          requests: requests.size,
          hosts: [...hosts],
          unknownServer: unknownServer.size,
        }))
        .sort((a, b) => a.reference.localeCompare(b.reference)),
  }
}

/** The lists of several definitions as one. */
export function mergeReferences(lists: readonly (readonly ImportReference[] | undefined)[]): ImportReference[] {
  const merged = new Map<string, ImportReference>()
  for (const item of lists.flatMap((list) => list ?? [])) {
    const known = merged.get(item.reference)
    merged.set(item.reference, known === undefined ? item : {
      reference: item.reference,
      places: [...new Set([...known.places, ...item.places])],
      requests: known.requests + item.requests,
      hosts: [...new Set([...known.hosts, ...item.hosts])],
      unknownServer: known.unknownServer + item.unknownServer,
    })
  }
  return [...merged.values()].sort((a, b) => a.reference.localeCompare(b.reference))
}
