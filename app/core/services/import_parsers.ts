import { parse as parseYaml } from "yaml"
import type { KeyValuePair } from "@shared/zod-schemas/KeyValuePairSchema"
import type { JsonValue } from "@shared/types/JsonValue"
import type { OpenApiNodeMeta } from "@shared/types/OpenApiNodeMeta"
import { isCredentialFreeReference, isReferenceOnlyValue } from "@shared/credentials/credentials"
import { detectSecretsInValue, redactBodyLeaves } from "./secret_utils"
import { openApiResponseSchemas } from "./openapi_response_schemas"
import { importGuard, mergeReferences } from "./import_references"
import type { ImportReference } from "@shared/types/ImportReference"
import { layoutWorkflowNodes } from "@shared/layout/workflowLayout"
import { regroupFor } from "@shared/layout/chapters"
import type { ChapterNode } from "@shared/types/ChapterNode"
import type { CanvasLayout } from "@shared/types/CanvasLayout"

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"

export type ImportedNode =
  | StartNode
  | HttpRequestNode
  | EndNode

export interface StartNode {
  readonly nodeId: string
  readonly type: "start"
  readonly label: string
  readonly position: { readonly x: number; readonly y: number }
  readonly config: Record<string, never>
}

export interface HttpRequestNode {
  readonly nodeId: string
  readonly type: "http-request"
  readonly label: string
  readonly position: { readonly x: number; readonly y: number }
  readonly config: {
    readonly method: HttpMethod
    readonly url: string
    readonly headers: KeyValuePair[]
    readonly queryParams: KeyValuePair[]
    readonly cookies: KeyValuePair[]
    readonly body?: string | undefined
    /** Present on a WSDL-imported operation, which sends a SOAP envelope. */
    readonly bodyType?: "soap" | undefined
    readonly soap?: { readonly version: "1.1" | "1.2"; readonly action?: string | undefined; readonly envelope: string } | undefined
    readonly timeout: number
    readonly followRedirects: boolean
    readonly extractors: Record<string, string>
    readonly openapiMeta?: OpenApiNodeMeta | undefined
    /** The spec's JSON body schema per documented status (see openapi_response_schemas.ts). */
    readonly responseSchemas?: Record<string, JsonValue> | undefined
  }
}

export interface EndNode {
  readonly nodeId: string
  readonly type: "end"
  readonly label: string
  readonly position: { readonly x: number; readonly y: number }
  readonly config: Record<string, never>
}

export interface ImportedEdge {
  readonly edgeId: string
  readonly source: string
  readonly target: string
  readonly label: null
}

export interface ParsedWorkflow {
  readonly name: string
  readonly description: string
  readonly nodes: readonly ImportedNode[]
  readonly edges: readonly ImportedEdge[]
  readonly variables: Record<string, never>
  readonly tags: readonly string[]
  /** The person's own values the file asks for, kept or not. Absent when it asks for none. */
  readonly references?: ImportReference[] | undefined
}

export interface OpenApiParseOptions {
  readonly baseUrl?: string
  readonly tagFilter?: readonly string[]
  readonly sanitize?: boolean
  /** The file's references to take over, by name (`env.BASE_URL`). None by default. */
  readonly keep?: readonly string[] | undefined
  /** Attach each operation's response body schemas as `responseSchemas` (default true). */
  readonly schemaAssertions?: boolean
  /** Which discovered Swagger definition this spec came from (multi-definition UIs). */
  readonly source?: OpenApiSourceContext
}

export interface OpenApiSourceContext {
  readonly definitionName?: string | undefined
  readonly definitionSpecUrl?: string | undefined
  readonly definitionScope?: string | undefined
  readonly sourceUiUrl?: string | undefined
}

/** One spec fetched from a Swagger UI definition list ("Select a definition" dropdown). */
export interface OpenApiDefinition {
  readonly name: string
  readonly specUrl: string
  readonly spec: Record<string, unknown>
}

export interface HarParseOptions {
  readonly importMode?: "linear" | "grouped"
  readonly sanitize?: boolean
  readonly keep?: readonly string[] | undefined
}

export interface CurlParseOptions {
  readonly sanitize?: boolean
}

export interface HarPreviewEntry {
  readonly method: string
  readonly url: string
  readonly headers: string
  readonly body: string
  readonly time: number
}

export interface HarDryRunResult {
  readonly stats: { readonly totalEntries: number; readonly nodes: number; readonly edges: number }
  readonly preview: readonly HarPreviewEntry[]
  readonly items: readonly HarPreviewEntry[]
  readonly references?: ImportReference[] | undefined
}

export interface CurlDryRunResult {
  readonly stats: { readonly totalRequests: number }
  readonly workflow: { readonly name: string; readonly nodeCount: number; readonly edgeCount: number }
}

export interface OpenApiPreviewData {
  readonly nodes: readonly ImportedNode[]
  readonly availableServers: readonly { readonly url: string; readonly description: string }[]
  readonly availableTags: readonly { readonly name: string; readonly description: string }[]
  readonly stats: {
    readonly apiTitle: string
    readonly apiVersion: string
    readonly totalEndpoints: number
    /** Definitions imported / discovered-but-unusable (multi-definition Swagger UIs). */
    readonly definitionCount?: number | undefined
    readonly failedDefinitionCount?: number | undefined
  }
  readonly workflow: { readonly nodeCount: number }
  /** Definitions that were discovered but could not be fetched/parsed. */
  readonly warnings?: readonly string[] | undefined
  readonly references?: ImportReference[] | undefined
}

/** What a Swagger UI page (or its initializer script / swagger-config JSON) points at. */
export interface SwaggerHints {
  readonly configUrls: readonly string[]
  readonly definitions: readonly { readonly name: string; readonly specUrl: string }[]
  readonly specUrls: readonly string[]
  readonly scriptUrls: readonly string[]
}

let idCounter = 0
function newId(): string {
  idCounter += 1
  return `import_${Date.now()}_${idCounter}`
}

export function resetIdCounter(): void {
  idCounter = 0
}

/** The `references` field of a result: left out when the file asks for nothing. */
export function asked(references: ImportReference[]): { references?: ImportReference[] } {
  return references.length > 0 ? { references } : {}
}

/** Where a node sits until `chainRequests` arranges the finished graph. */
export const UNPLACED = { x: 0, y: 0 }

function kvToString(kv: Record<string, string>): string {
  return Object.entries(kv)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")
}

function kvToPairs(kv: Record<string, string>): KeyValuePair[] {
  return Object.entries(kv).map(([key, value]) => ({ key, value }))
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 3)}...`
}

function normalizeMethod(method: string | undefined): HttpMethod {
  const upper = (method ?? "GET").toUpperCase()
  if (upper === "POST" || upper === "PUT" || upper === "PATCH" || upper === "DELETE" || upper === "HEAD" || upper === "OPTIONS") {
    return upper
  }
  return "GET"
}

/** Start → the requests in order → End, arranged. */
export function chainRequests<N extends { readonly nodeId: string; readonly type: string; readonly position: { readonly x: number; readonly y: number } }>(
  requests: readonly N[],
  layout: CanvasLayout = "rows",
): { nodes: (StartNode | N | EndNode)[]; edges: ImportedEdge[] } {
  const start: StartNode = { nodeId: newId(), type: "start", label: "Start", position: UNPLACED, config: {} }
  const end: EndNode = { nodeId: newId(), type: "end", label: "End", position: UNPLACED, config: {} }
  const nodes = [start, ...requests, end]
  const edges = nodes.slice(1).map((node, i): ImportedEdge => ({ edgeId: newId(), source: nodes[i]!.nodeId, target: node.nodeId, label: null }))
  return { nodes: arrangeImported(nodes, edges, layout), edges }
}

/** Lay out an imported chain, in chapters when the layout is a map. */
export function arrangeImported<N extends ChapterNode>(nodes: readonly N[], edges: readonly ImportedEdge[], layout: CanvasLayout): N[] {
  return layoutWorkflowNodes(regroupFor(layout, nodes, edges, newId), edges, layout)
}

// ── cURL ──────────────────────────────────────────────────────────────────────

export function parseCurlCommands(input: string, opts: CurlParseOptions = {}): ParsedWorkflow {
  const sanitize = opts.sanitize ?? true
  const commands = splitCurlCommands(input)
  if (commands.length === 0) throw new Error("No valid curl commands found")

  const httpNodes: HttpRequestNode[] = []
  for (let i = 0; i < commands.length; i++) {
    const node = parseOneCurl(commands[i]!, sanitize)
    if (node) httpNodes.push(node)
  }
  const { nodes, edges } = chainRequests(httpNodes)

  const now = new Date().toISOString().replace("T", " ").slice(0, 16)
  return {
    name: `Imported from curl - ${now}`,
    description: `Imported ${httpNodes.length} HTTP requests from curl commands`,
    nodes,
    edges,
    variables: {},
    tags: ["curl-import"],
  }
}

function splitCurlCommands(input: string): string[] {
  const commands: string[] = []
  const current: string[] = []

  const flush = () => {
    if (current.length > 0) {
      const normalized = normalizeCurl(current.join("\n"))
      if (normalized) commands.push(normalized)
      current.length = 0
    }
  }

  for (const line of input.split("\n")) {
    const stripped = line.trim()
    if (!stripped) continue
    if (stripped.startsWith("curl")) {
      flush()
      current.push(line)
    } else {
      current.push(line)
    }
  }
  flush()

  const expanded: string[] = []
  for (const cmd of commands) {
    for (const part of cmd.split("&&")) {
      const trimmed = part.trim()
      if (trimmed.startsWith("curl")) expanded.push(trimmed)
    }
  }
  return expanded
}

function normalizeCurl(cmd: string): string {
  return cmd.replace(/\\\s*\n\s*/g, " ").trim()
}

/**
 * Import sanitizers withhold a detected secret, but a `{{...}}` indirection is
 * wiring, not a credential: keep it so an imported workflow's
 * `{{variables.token}}`/`{{secrets.TOKEN}}` slot survives. `looksSecret` is the
 * caller's detection result (key-aware for headers/cookies, value-only for a
 * body), and a reference carrying credential material outside its `{{...}}`
 * span is still withheld.
 */
function redactImportedValue(value: string, looksSecret: boolean): string {
  return looksSecret && !isCredentialFreeReference(value) ? "[FILTERED]" : value
}

/**
 * Sanitize an imported request body. A JSON body is walked leaf-by-leaf with
 * the same shared redactor the export bundler uses: sensitive key names and
 * credential-shaped leaves become `[FILTERED]` while `{{...}}` references
 * survive, so a reference next to a literal password does not launder it. A
 * non-JSON body keeps a value that is nothing but references, and is withheld
 * whole when the broad import heuristic detects a secret — a reference anywhere
 * must not smuggle a literal `password=...`.
 */
function sanitizeImportedBody(body: string): string {
  try {
    JSON.parse(body)
  } catch {
    if (isReferenceOnlyValue(body)) return body
    return detectSecretsInValue(body) ? "[FILTERED]" : body
  }
  return redactBodyLeaves(body, "[FILTERED]")
}

function parseOneCurl(raw: string, sanitize: boolean): HttpRequestNode | null {
  try {
    let cmd = raw
    if (cmd.startsWith("curl ")) cmd = cmd.slice(5).trim()
    const tokens = shellSplit(cmd)

    let method: HttpMethod = "GET"
    let url: string | null = null
    const headers: Record<string, string> = {}
    const cookies: Record<string, string> = {}
    let body: string | undefined

    let i = 0
    while (i < tokens.length) {
      const token = tokens[i] ?? ""
      if (!token) { i++; continue }
      if (token === "-X" || token === "--request") {
        if (i + 1 < tokens.length) { method = normalizeMethod(tokens[i + 1]); i += 2; continue }
      } else if (token === "-u" || token === "--url") {
        if (i + 1 < tokens.length) { url = tokens[i + 1] ?? null; i += 2; continue }
      } else if (token === "-H" || token === "--header") {
        if (i + 1 < tokens.length) {
          const h = tokens[i + 1] ?? ""
          const colonIdx = h.indexOf(":")
          if (colonIdx > 0) {
            const k = h.slice(0, colonIdx).trim()
            const v = h.slice(colonIdx + 1).trim()
            headers[k] = sanitize ? redactImportedValue(v, detectSecretsInValue(`${k}:${v}`)) : v
          }
          i += 2; continue
        }
      } else if (token === "-b" || token === "--cookie") {
        if (i + 1 < tokens.length) {
          for (const part of (tokens[i + 1] ?? "").split(";")) {
            const eq = part.trim().indexOf("=")
            if (eq > 0) {
              const k = part.trim().slice(0, eq)
              const v = part.trim().slice(eq + 1)
              cookies[k] = sanitize ? redactImportedValue(v, detectSecretsInValue(`${k}=${v}`) || detectSecretsInValue(v)) : v
            }
          }
          i += 2; continue
        }
      } else if (token === "-d" || token === "--data" || token === "--data-raw") {
        if (i + 1 < tokens.length) {
          const raw = tokens[i + 1] ?? ""
          body = sanitize ? sanitizeImportedBody(raw) : raw
          if (method === "GET") method = "POST"
          i += 2; continue
        }
      } else if (!token.startsWith("-") && url === null) {
        url = token; i++; continue
      }
      i++
    }

    if (!url) return null

    const parsed = new URL(url)
    const host = parsed.host
    const path = parsed.pathname || "/"
    const queryParams: Record<string, string> = {}
    parsed.searchParams.forEach((v, k) => { queryParams[k] = v })

    const label = `[${method}] ${host}${truncate(path, 40)}`
    const config: HttpRequestNode["config"] = {
      method,
      url,
      headers: kvToPairs(headers),
      queryParams: kvToPairs(queryParams),
      cookies: kvToPairs(cookies),
      timeout: 30,
      followRedirects: true,
      extractors: {},
      ...(body !== undefined ? { body } : {}),
    }

    return {
      nodeId: newId(),
      type: "http-request",
      label,
      position: UNPLACED,
      config,
    }
  } catch {
    return null
  }
}

function shellSplit(cmd: string): string[] {
  const tokens: string[] = []
  let current = ""
  let inQuote: string | null = null
  for (const ch of cmd) {
    if (inQuote) {
      if (ch === inQuote) { inQuote = null } else { current += ch }
    } else if (ch === "'" || ch === '"') {
      inQuote = ch
    } else if (ch === " " || ch === "\t") {
      if (current) { tokens.push(current); current = "" }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

// ── HAR ───────────────────────────────────────────────────────────────────────

function extractHarPairs(
  items: { name?: string; value?: string }[] | undefined,
  sanitize: boolean,
  detect: (key: string, value: string) => boolean,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const item of items ?? []) {
    const k = item.name ?? ""
    const v = item.value ?? ""
    out[k] = sanitize ? redactImportedValue(v, detect(k, v)) : v
  }
  return out
}

function extractHarHeaders(request: Record<string, unknown>, sanitize: boolean): Record<string, string> {
  return extractHarPairs(
    request["headers"] as { name?: string; value?: string }[] | undefined,
    sanitize,
    (k, v) => detectSecretsInValue(`${k}:${v}`),
  )
}

function extractHarCookies(request: Record<string, unknown>, sanitize: boolean): Record<string, string> {
  return extractHarPairs(
    request["cookies"] as { name?: string; value?: string }[] | undefined,
    sanitize,
    (k, v) => detectSecretsInValue(`${k}=${v}`) || detectSecretsInValue(v),
  )
}

function extractHarBody(request: Record<string, unknown>, sanitize: boolean): string {
  const postData = (request["postData"] ?? {}) as Record<string, unknown>
  const rawBody = (postData["text"] as string) ?? ""
  return sanitize && rawBody ? sanitizeImportedBody(rawBody) : rawBody
}

function harEntryQueryParams(
  request: Record<string, unknown>,
  parsed: URL | null,
): Record<string, string> {
  const queryParams: Record<string, string> = {}
  const harQs = (request["queryString"] as { name?: string; value?: string }[]) ?? []
  if (harQs.length > 0) {
    for (const qp of harQs) queryParams[qp.name ?? ""] = qp.value ?? ""
  } else if (parsed?.search) {
    parsed.searchParams.forEach((v, k) => { queryParams[k] = v })
  }
  return queryParams
}

function harEntryToHttpNode(entry: Record<string, unknown>, sanitize: boolean): HttpRequestNode {
  const request = (entry["request"] ?? {}) as Record<string, unknown>
  const method = normalizeMethod(request["method"] as string | undefined)
  const url = (request["url"] as string) ?? ""

  const parsed = safeUrl(url)
  const host = parsed?.host ?? ""
  const path = parsed?.pathname ?? "/"
  const body = extractHarBody(request, sanitize)

  const config: HttpRequestNode["config"] = {
    method,
    url,
    headers: kvToPairs(extractHarHeaders(request, sanitize)),
    queryParams: kvToPairs(harEntryQueryParams(request, parsed)),
    cookies: kvToPairs(extractHarCookies(request, sanitize)),
    timeout: 30,
    followRedirects: true,
    extractors: {},
    ...(body ? { body } : {}),
  }

  return {
    nodeId: newId(),
    type: "http-request",
    label: `[${method}] ${host}${truncate(path, 40)}`,
    position: UNPLACED,
    config,
  }
}

export function parseHarData(data: Record<string, unknown>, opts: HarParseOptions = {}): ParsedWorkflow {
  const sanitize = opts.sanitize ?? true
  const log = data["log"] as Record<string, unknown> | undefined
  const entries = ((log?.["entries"]) as Record<string, unknown>[] | undefined) ?? []
  if (entries.length === 0) throw new Error("HAR file contains no entries")

  const guard = importGuard(opts.keep)
  const httpNodes = entries.map((entry) => {
    const node = harEntryToHttpNode(entry, sanitize)
    return { ...node, config: guard.request(node.config) }
  })

  const { nodes, edges } = chainRequests(httpNodes)

  const now = new Date().toISOString().replace("T", " ").slice(0, 16)
  return {
    name: `Imported from HAR - ${now}`,
    description: `Imported ${entries.length} HTTP requests from HAR file`,
    nodes,
    edges,
    variables: {},
    tags: ["har-import"],
    ...asked(guard.references()),
  }
}

export function harDryRun(data: Record<string, unknown>, opts: HarParseOptions = {}): HarDryRunResult {
  const sanitize = opts.sanitize ?? true
  const log = data["log"] as Record<string, unknown> | undefined
  const entries = ((log?.["entries"]) as Record<string, unknown>[] | undefined) ?? []

  const guard = importGuard(opts.keep)
  const toPreviewEntry = (entry: Record<string, unknown>): HarPreviewEntry => {
    const request = (entry["request"] ?? {}) as Record<string, unknown>
    const method = (request["method"] as string) ?? "GET"
    const url = (request["url"] as string) ?? ""

    const headers = extractHarHeaders(request, sanitize)
    const body = extractHarBody(request, sanitize)

    return {
      method,
      // The headers as the one text they are imported as, so nothing comes together afterwards.
      ...guard.request({ url, headers: kvToString(headers), body }),
      time: (entry["time"] as number) ?? 0,
    }
  }

  const items = entries.map(toPreviewEntry)
  return {
    stats: { totalEntries: entries.length, nodes: entries.length + 2, edges: entries.length + 1 },
    preview: items.slice(0, 10),
    items,
    ...asked(guard.references()),
  }
}

// ── OpenAPI ───────────────────────────────────────────────────────────────────

interface SpecServer {
  readonly url: string
  readonly description?: string
}

/** The entries of a document's `servers` list that give an address as text. */
function serversOf(spec: Record<string, unknown>): readonly SpecServer[] {
  const list: unknown = spec["servers"]
  return Array.isArray(list) ? list.filter((each): each is SpecServer => typeof (each as { url?: unknown } | null)?.url === "string") : []
}

export function parseOpenApiSpec(
  spec: Record<string, unknown>,
  opts: OpenApiParseOptions = {},
): ParsedWorkflow {
  const sanitize = opts.sanitize ?? true
  const paths = (spec["paths"] ?? {}) as Record<string, Record<string, unknown>>
  if (Object.keys(paths).length === 0) throw new Error("OpenAPI spec contains no paths")

  const servers = serversOf(spec)
  const host = spec["host"] as string | undefined
  const schemes = (spec["schemes"] as string[]) ?? ["https"]
  const hostUrl = host ? `${schemes[0] ?? "https"}://${host}${(spec["basePath"] as string) ?? ""}` : ""
  // Blank is no address at all.
  const askedBase = opts.baseUrl?.trim()
  let baseUrl = askedBase || servers[0]?.url || hostUrl
  // An address the file does not name is one the person typed, and theirs to fill.
  const typedBase = Boolean(askedBase) && askedBase !== hostUrl && !servers.some((server) => server.url.trim() === askedBase)
  // A relative `servers` entry (springdoc's default is "/") is relative to wherever
  // the spec was served from, so requests must point at that host, not at "//path".
  if (baseUrl.startsWith("/") && opts.source?.definitionSpecUrl) {
    const absolute = safeUrl(new URL(baseUrl, opts.source.definitionSpecUrl).toString())
    if (absolute) baseUrl = absolute.toString()
  }
  // The lookbehind starts a run of slashes once; without it the time grows with its square.
  baseUrl = baseUrl.replace(/(?<!\/)\/+$/, "")

  const tagFilter = opts.tagFilter && opts.tagFilter.length > 0 ? new Set(opts.tagFilter) : null

  const httpNodes: HttpRequestNode[] = []
  const guard = importGuard(opts.keep)

  const methods = ["get", "post", "put", "patch", "delete", "head", "options"] as const
  for (const [path, pathItem] of Object.entries(paths)) {
    for (const method of methods) {
      const operation = pathItem[method] as Record<string, unknown> | undefined
      if (!operation) continue

      const opTags = (operation["tags"] as string[]) ?? []
      if (tagFilter && !opTags.some((t) => tagFilter.has(t))) continue

      const fullUrl = baseUrl ? `${baseUrl}${path}` : path
      const queryParams: Record<string, string> = {}
      const headers: Record<string, string> = {}

      for (const param of ((operation["parameters"] as Record<string, unknown>[]) ?? [])) {
        const name = (param["name"] as string) ?? ""
        const paramIn = (param["in"] as string) ?? ""
        const schema = (param["schema"] as Record<string, unknown>) ?? {}
        const example = schema["example"] !== undefined ? String(schema["example"]) : ""
        if (paramIn === "query") queryParams[name] = example
        else if (paramIn === "header") {
          headers[name] = sanitize ? redactImportedValue(example, detectSecretsInValue(`${name}:${example}`)) : example
        }
      }

      let body: string | undefined
      const requestBody = operation["requestBody"] as Record<string, unknown> | undefined
      if (requestBody) {
        const content = (requestBody["content"] as Record<string, Record<string, unknown>>) ?? {}
        if (content["application/json"]) {
          const schema = (content["application/json"]["schema"] as Record<string, unknown>) ?? {}
          const exampleData = generateExampleFromSchema(schema, spec)
          if (exampleData !== null) body = JSON.stringify(exampleData, null, 2)
          headers["Content-Type"] = "application/json"
        }
      }

      const operationId = (operation["operationId"] as string) ?? ""
      const summary = (operation["summary"] as string) ?? ""
      const labelText = operationId || summary || path
      const label = `[${method.toUpperCase()}] ${truncate(labelText, 40)}`

      const normalizedPath = normalizeOpenApiPath(path)
      const src = opts.source ?? {}
      const scope = src.definitionScope ?? ""

      const responseSchemas = opts.schemaAssertions === false ? undefined : openApiResponseSchemas(operation, spec)
      const config: HttpRequestNode["config"] = {
        method: normalizeMethod(method),
        url: fullUrl,
        headers: kvToPairs(headers),
        queryParams: kvToPairs(queryParams),
        cookies: [],
        timeout: 30,
        followRedirects: true,
        extractors: {},
        ...(body !== undefined ? { body } : {}),
        ...(responseSchemas !== undefined ? { responseSchemas } : {}),
        openapiMeta: {
          source: "openapi",
          method: method.toUpperCase(),
          path: normalizedPath,
          operationId: operationId || null,
          fingerprint: `${scope}|${method.toUpperCase()}|${normalizedPath}|${operationId}`,
          ...(src.definitionName ? { definitionName: src.definitionName } : {}),
          ...(src.definitionSpecUrl ? { definitionSpecUrl: src.definitionSpecUrl } : {}),
          ...(scope ? { definitionScope: scope } : {}),
          ...(src.sourceUiUrl ? { sourceUiUrl: src.sourceUiUrl } : {}),
        },
      }

      httpNodes.push({
        nodeId: newId(),
        type: "http-request",
        label,
        position: UNPLACED,
        config: guard.request(config, typedBase ? { typedUrl: baseUrl } : {}),
      })
    }
  }

  const { nodes, edges } = chainRequests(httpNodes)

  const info = (spec["info"] ?? {}) as Record<string, unknown>
  const apiTitle = (info["title"] as string) ?? "API"
  const now = new Date().toISOString().replace("T", " ").slice(0, 16)
  return {
    name: `Imported from OpenAPI - ${apiTitle} - ${now}`,
    description: `Imported ${httpNodes.length} endpoints from OpenAPI specification`,
    nodes,
    edges,
    variables: {},
    tags: ["openapi-import"],
    ...asked(guard.references()),
  }
}

export function openApiPreview(
  spec: Record<string, unknown>,
  opts: OpenApiParseOptions = {},
): OpenApiPreviewData {
  const parsed = parseOpenApiSpec(spec, opts)
  const httpNodes = parsed.nodes.filter((n): n is HttpRequestNode => n.type === "http-request")
  const info = (spec["info"] ?? {}) as Record<string, unknown>

  const servers = serversOf(spec).map((s) => ({
    url: s.url,
    description: s.description ?? "",
  }))

  const tagSet = new Map<string, string>()
  const paths = (spec["paths"] ?? {}) as Record<string, Record<string, unknown>>
  for (const pathItem of Object.values(paths)) {
    for (const method of ["get", "post", "put", "patch", "delete", "head", "options"]) {
      const op = pathItem[method] as Record<string, unknown> | undefined
      if (!op) continue
      for (const tag of ((op["tags"] as string[]) ?? [])) {
        if (!tagSet.has(tag)) tagSet.set(tag, "")
      }
    }
  }
  const availableTags = [...tagSet.entries()].map(([name, description]) => ({ name, description }))

  return {
    nodes: httpNodes,
    availableServers: servers,
    availableTags,
    stats: {
      apiTitle: (info["title"] as string) ?? "API",
      apiVersion: (info["version"] as string) ?? "0.0.0",
      totalEndpoints: httpNodes.length,
    },
    workflow: { nodeCount: parsed.nodes.length },
    ...asked(parsed.references ?? []),
  }
}

function normalizeOpenApiPath(path: string): string {
  if (!path) return "/"
  let normalized = path.trim()
  if (!normalized.startsWith("/")) normalized = `/${normalized}`
  normalized = normalized.replace(/\/\/+/g, "/")
  return normalized
}

// A schema graph is a DAG, not a tree. `activeRefs` stops a $ref that loops
// back to an ancestor, but a shared component referenced from many places is
// still re-expanded at each one, so a diamond-shaped model grows
// combinatorially. Measured on a real 13-service gateway: one 528 KB
// definition produced 258 MB of example bodies (43 MB on a single endpoint),
// which pinned the Electron main process for ~1.4 s building it and then had
// to cross IPC into the renderer — the whole app froze on every load.
// `depth` bounds nesting, the shared `budget` bounds total fan-out. A
// truncated example is still a usable starting body; a 43 MB one is not.
const MAX_EXAMPLE_DEPTH = 8
const MAX_EXAMPLE_VALUES = 2000

interface ExampleWalk {
  activeRefs: ReadonlySet<string>
  depth: number
  /** Shared by reference across the whole walk, so siblings draw on one pool. */
  budget: { left: number }
}

function newExampleWalk(): ExampleWalk {
  return { activeRefs: new Set(), depth: 0, budget: { left: MAX_EXAMPLE_VALUES } }
}

const PRIMITIVE_EXAMPLES: Record<string, unknown> = {
  string: "string",
  integer: 0,
  number: 0,
  boolean: false,
}

function generateExampleFromSchema(
  schema: Record<string, unknown>,
  rootSpec: Record<string, unknown>,
  walk: ExampleWalk = newExampleWalk(),
): unknown {
  if (walk.budget.left <= 0) return null
  walk.budget.left -= 1
  if (schema["example"] !== undefined) return schema["example"]
  const ref = schema["$ref"] as string | undefined
  if (ref) return exampleFromRef(ref, rootSpec, walk)
  const type = schema["type"] as string | undefined
  if (type === "object") return exampleForObject(schema, rootSpec, walk)
  if (type === "array") return exampleForArray(schema, rootSpec, walk)
  return type && type in PRIMITIVE_EXAMPLES ? PRIMITIVE_EXAMPLES[type] : null
}

function exampleFromRef(
  ref: string,
  rootSpec: Record<string, unknown>,
  walk: ExampleWalk,
): unknown {
  if (walk.activeRefs.has(ref)) return null
  const resolved = resolveRef(ref, rootSpec)
  if (resolved) {
    return generateExampleFromSchema(resolved, rootSpec, {
      ...walk,
      activeRefs: new Set([...walk.activeRefs, ref]),
    })
  }
  return null
}

function exampleForObject(
  schema: Record<string, unknown>,
  rootSpec: Record<string, unknown>,
  walk: ExampleWalk,
): Record<string, unknown> | null {
  if (walk.depth >= MAX_EXAMPLE_DEPTH) return null
  const props = (schema["properties"] as Record<string, Record<string, unknown>>) ?? {}
  const result: Record<string, unknown> = {}
  const inner: ExampleWalk = { ...walk, depth: walk.depth + 1 }
  for (const [k, v] of Object.entries(props)) {
    const example = generateExampleFromSchema(v, rootSpec, inner)
    if (example !== null) result[k] = example
  }
  return result
}

function exampleForArray(
  schema: Record<string, unknown>,
  rootSpec: Record<string, unknown>,
  walk: ExampleWalk,
): unknown[] | null {
  if (walk.depth >= MAX_EXAMPLE_DEPTH) return null
  const items = schema["items"] as Record<string, unknown> | undefined
  if (!items) return []
  const example = generateExampleFromSchema(items, rootSpec, { ...walk, depth: walk.depth + 1 })
  return example !== null ? [example] : []
}

function resolveRef(ref: string, root: Record<string, unknown>): Record<string, unknown> | null {
  if (!ref.startsWith("#/")) return null
  const parts = ref.slice(2).split("/")
  let current: unknown = root
  for (const part of parts) {
    if (typeof current !== "object" || current === null) return null
    current = (current as Record<string, unknown>)[part]
  }
  return typeof current === "object" && current !== null ? (current as Record<string, unknown>) : null
}

// ── YAML / JSON parsing ──────────────────────────────────────────────────────

export function parseSpecText(text: string): Record<string, unknown> {
  const trimmed = text.trim()
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as Record<string, unknown>
  }
  const parsed = parseYaml(trimmed)
  if (typeof parsed !== "object" || parsed === null) throw new Error("Invalid spec format")
  return parsed as Record<string, unknown>
}

function safeUrl(url: string): URL | null {
  try { return new URL(url) } catch { return null }
}

// ── Swagger UI discovery ──────────────────────────────────────────────────────

// Swagger UI stores its own config in JS (`SwaggerUIBundle({...})`), in a
// separate `swagger-initializer.js`, or behind a `configUrl` that returns JSON —
// so the same regexes have to run over HTML, JS and JSON alike.
const CONFIG_URL_RE = /["']?configUrl["']?\s*[:=]\s*["']([^"']+)["']/g
// A page is a stranger's text, so a pattern may not take time that grows with the square of its size:
// a list is matched to the end of the text when nothing closes it, what stands before `src` in a tag
// has a limit, and a link is looked through once for the words that make it one.
const URLS_ARRAY_RE = /["']?urls["']?\s*[:=]\s*\[([^\]]*)(\]|$)/
const URL_ENTRY_RE = /\{[^{}]*\}/g
const SINGLE_URL_RE = /["']?url["']?\s*[:=]\s*["']([^"']+)["']/g
const SCRIPT_SRC_RE = /<script[^>]{1,2000}src\s*=\s*["']([^"']+)["']/gi
const SPEC_LINK_RE = /(?:href|src)\s*=\s*["'](?=[^"']*(?:swagger|openapi|api-docs))([^"']*)["']/gi
// swagger-ui's own bundles are megabytes of library code with no config in them.
const UI_ASSET_RE = /swagger-ui(-bundle|-standalone-preset|-es-bundle[\w-]*)?\.js$/i

function resolveSpecUrl(candidate: string, baseUrl: string): string | null {
  const trimmed = candidate.trim()
  if (!trimmed) return null
  try { return new URL(trimmed, baseUrl).toString() } catch { return null }
}

function collectSpecUrls(text: string, pattern: RegExp, baseUrl: string): Set<string> {
  const urls = new Set<string>()
  for (const m of text.matchAll(pattern)) {
    const resolved = m[1] ? resolveSpecUrl(m[1], baseUrl) : null
    if (resolved) urls.add(resolved)
  }
  return urls
}

/** The `urls: [...]` block of a page, when the list is closed. */
function urlsBlockOf(text: string): RegExpMatchArray | null {
  const block = text.match(URLS_ARRAY_RE)
  return block?.[2] === "]" ? block : null
}

function collectDefinitions(text: string, baseUrl: string): { name: string; specUrl: string }[] {
  // The `urls: [...]` array is the multi-definition dropdown; pull it out first
  // so the single-`url` match below can't pick up one of its entries.
  const urlsBlock = urlsBlockOf(text)
  const definitions: { name: string; specUrl: string }[] = []
  for (const entry of (urlsBlock?.[1] ?? "").match(URL_ENTRY_RE) ?? []) {
    const urlMatch = entry.match(/["']?url["']?\s*:\s*["']([^"']+)["']/)
    if (!urlMatch?.[1]) continue
    const resolved = resolveSpecUrl(urlMatch[1], baseUrl)
    if (!resolved) continue
    const nameMatch = entry.match(/["']?name["']?\s*:\s*["']([^"']+)["']/)
    definitions.push({ name: nameMatch?.[1]?.trim() || urlMatch[1].trim(), specUrl: resolved })
  }
  return definitions
}

export function extractSwaggerHints(text: string, baseUrl: string): SwaggerHints {
  const configUrls = collectSpecUrls(text, CONFIG_URL_RE, baseUrl)

  // Strip the `urls: [...]` block before the single-`url` scan so its entries
  // can't be picked up as a lone definition.
  const urlsBlock = urlsBlockOf(text)
  const rest = urlsBlock ? text.replace(urlsBlock[0], "") : text
  const specUrls = collectSpecUrls(rest, SINGLE_URL_RE, baseUrl)
  for (const url of collectSpecUrls(text, SPEC_LINK_RE, baseUrl)) specUrls.add(url)

  const scriptUrls = new Set<string>()
  for (const url of collectSpecUrls(text, SCRIPT_SRC_RE, baseUrl)) {
    if (!UI_ASSET_RE.test(url)) scriptUrls.add(url)
  }

  return {
    configUrls: [...configUrls],
    definitions: collectDefinitions(text, baseUrl),
    specUrls: [...specUrls].filter((u) => !configUrls.has(u)),
    scriptUrls: [...scriptUrls],
  }
}

/** Definition list from a swagger-config document (`{"urls": [{url, name}]}`). */
export function definitionsFromSwaggerConfig(
  config: Record<string, unknown>,
  configUrl: string,
): readonly { readonly name: string; readonly specUrl: string }[] {
  const resolve = (candidate: string): string | null => {
    try { return new URL(candidate.trim(), configUrl).toString() } catch { return null }
  }
  const out: { name: string; specUrl: string }[] = []
  for (const item of (Array.isArray(config["urls"]) ? config["urls"] : []) as Record<string, unknown>[]) {
    const raw = typeof item?.["url"] === "string" ? item["url"] : ""
    const resolved = raw ? resolve(raw) : null
    if (!resolved) continue
    const name = typeof item["name"] === "string" ? item["name"].trim() : ""
    out.push({ name: name || raw.trim(), specUrl: resolved })
  }
  const single = typeof config["url"] === "string" ? resolve(config["url"]) : null
  if (single) out.push({ name: "Default", specUrl: single })
  return out
}

export function definitionScope(name: string, specUrl: string): string {
  const seed = name.trim() || specUrl.trim() || "definition"
  return seed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "definition"
}

// ── Multi-definition merge ───────────────────────────────────────────────────

/** Merge per-definition workflows into one graph, labelling nodes by definition. */
export function mergeParsedWorkflows(
  parts: readonly { readonly name: string; readonly workflow: ParsedWorkflow }[],
): ParsedWorkflow {
  if (parts.length === 1) return parts[0]!.workflow
  const httpNodes: HttpRequestNode[] = []
  for (const part of parts) {
    for (const node of part.workflow.nodes) {
      if (node.type !== "http-request") continue
      httpNodes.push({ ...node, label: `[${part.name}] ${node.label}`, position: UNPLACED })
    }
  }
  const now = new Date().toISOString().replace("T", " ").slice(0, 16)
  return {
    name: `Imported from OpenAPI - Multiple APIs - ${now}`,
    description: `Imported ${httpNodes.length} endpoints from ${parts.length} OpenAPI definitions`,
    ...chainRequests(httpNodes),
    variables: {},
    tags: ["openapi-import"],
    ...asked(mergeReferences(parts.map((part) => part.workflow.references))),
  }
}

/** Merge per-definition previews into one, labelling nodes by definition. */
export function mergeOpenApiPreviews(
  parts: readonly { readonly name: string; readonly preview: OpenApiPreviewData }[],
): OpenApiPreviewData {
  if (parts.length === 1) return parts[0]!.preview
  const nodes: ImportedNode[] = []
  const servers = new Map<string, string>()
  const tags = new Map<string, string>()
  for (const part of parts) mergeOpenApiPart(part, nodes, servers, tags)
  return {
    nodes,
    availableServers: [...servers].map(([url, description]) => ({ url, description })),
    availableTags: [...tags].map(([name, description]) => ({ name, description })),
    stats: { apiTitle: "Multiple APIs", apiVersion: "", totalEndpoints: nodes.length },
    workflow: { nodeCount: nodes.length + 2 },
    ...asked(mergeReferences(parts.map((part) => part.preview.references))),
  }
}

function mergeOpenApiPart(
  part: { readonly name: string; readonly preview: OpenApiPreviewData },
  nodes: ImportedNode[],
  servers: Map<string, string>,
  tags: Map<string, string>,
): void {
  for (const node of part.preview.nodes) {
    nodes.push(node.type === "http-request" ? { ...node, label: `[${part.name}] ${node.label}` } : node)
  }
  for (const server of part.preview.availableServers) if (!servers.has(server.url)) servers.set(server.url, server.description)
  for (const tag of part.preview.availableTags) if (!tags.has(tag.name)) tags.set(tag.name, tag.description)
}
