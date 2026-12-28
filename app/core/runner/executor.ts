import { AsyncLocalStorage } from "node:async_hooks"
import type { ClockProvider, RngProvider } from "./harness/providers"
import { FormData as UndiciFormData, Response as UndiciResponse, type RequestInit as UndiciRequestInit } from "undici"
import { DynamicFunctions } from "./dynamic_functions"
import { filesSentBy } from "./run_files"
import { CookieJar } from "tough-cookie"
import { SafeHttp, SafeUrlError, describeNetworkError, type OutgoingRequest } from "./safe_http"
import { sentRequest, storedAddress } from "./sent_request"
import { OAuthError, oauthAccessToken, type OAuthTokenCache } from "./oauth"
import { AuthError } from "./auth_error"
import { signAwsSigV4 } from "./aws_sigv4"
import { digestAuthorization, parseDigestChallenge } from "./digest_auth"
import { signJwt } from "./jwt"
import { toHeaderRecord, type OriginBound } from "./safe_http"
import { StreamHandshakeError, collectStreamMessages, type StreamAdapter, type StreamMessage } from "./stream_listener"
import { SseAdapter } from "./streams/sse"
import { WebsocketAdapter, type WebsocketMessageToSend } from "./streams/websocket"
import { callUnary, loadGrpcSchema, type GrpcConnection, type GrpcSchemaSource } from "./grpc"
import { GrpcStreamAdapter } from "./streams/grpc"
import { GrpcSchemaError } from "./grpc_schema"
import { runScript, type ScriptRequest, type ScriptResponse, type ScriptRunResult } from "./script_sandbox"
import { RegexSandbox } from "./regex_sandbox"
import { compileSchema, MAX_SCHEMA_VIOLATIONS, schemaViolations } from "./json_schema"
import type { Validator } from "@cfworker/json-schema"
import { ASSERTION_VALUE_TYPES, parseSchemaValue } from "@shared/analysis/assertion_expected"
import type { SchemaViolation } from "@shared/types/SchemaViolation"
import { SECRET_PLACEHOLDER, extractSecretRefsFromString, scriptSecretNames } from "../services/secret_utils"
import { createSecretMasker, withoutCutSecret, type SecretMasker } from "./secret_masker"
import { isMasked, type ResumeSeed } from "./resume"
import { MAX_RESPONSE_BODY_BYTES } from "../db"
import type { RunEvent } from "@shared/types/RunProgressEvent"
import type { RunnerNodeStatus } from "@shared/types/RunnerNodeStatus"
import type { RunResult } from "@shared/types/RunResult"
import type { JsonValue } from "@shared/types/JsonValue"
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation"
import type { AssertionOperator } from "@shared/types/AssertionOperator"
import type { AssertionSource } from "@shared/types/AssertionSource"
import type { ContractMode } from "@shared/types/ContractMode"
import type { ExtractorOutcome } from "@shared/types/ExtractorOutcome"
import type { ExtractorResolution } from "@shared/types/ExtractorResolution"
import type { HttpAttempt } from "@shared/types/HttpAttempt"
import type { SentCookie } from "@shared/types/SentCookie"
import type { SentRequest } from "@shared/types/SentRequest"
import type { HttpRetryConfig } from "@shared/types/HttpRetryConfig"
import type { OAuth2AuthConfig } from "@shared/types/OAuth2AuthConfig"
import type { AwsSigV4AuthConfig } from "@shared/types/AwsSigV4AuthConfig"
import type { DigestAuthConfig } from "@shared/types/DigestAuthConfig"
import type { JwtAuthConfig } from "@shared/types/JwtAuthConfig"
import type { HttpScriptsConfig } from "@shared/types/HttpScriptsConfig"
import type { GraphqlBody } from "@shared/types/GraphqlBody"
import type { JsonrpcBody } from "@shared/types/JsonrpcBody"
import type { ScriptOutcome } from "@shared/types/ScriptOutcome"
import { DEFAULT_SCRIPT_TIMEOUT_MS } from "@shared/zod-schemas/HttpScriptsConfigSchema"
import { WORKFLOW_CALL_FOR_EACH_MAX_CONCURRENCY, WORKFLOW_CALL_FOR_EACH_MAX_ITERATIONS } from "@shared/zod-schemas/WorkflowCallForEachSchema"
import { isQueryPath, readDotPath, resolveExtractorPath } from "@shared/extractors/extractorPath"
import { findSoapFault } from "@shared/extractors/xmlDocument"
import { extractorMissError, extractorMisses } from "@shared/extractors/extractorWarnings"
import type { SoapBody } from "@shared/types/SoapBody"
import type { SoapFault } from "@shared/types/SoapFault"
import { compareSnapshot, describeSnapshotDifference, snapshotValue, type SnapshotStore } from "./snapshots"
import { findCycles, successorMap, browserParallelNodeIds } from "@shared/analysis/workflow_graph_analyzer"
import type { JsonValueType } from "@shared/types/JsonValueType"
import type { StreamFinishCondition } from "@shared/types/StreamFinishCondition"
import type { Page } from "playwright-core"
import type { BrowserStepResult } from "@shared/types/BrowserStepResult"
import { BrowserNeedsReviewReasonSchema, BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import {
  BROWSER_STEP_PREFIX,
  BrowserSession,
  BrowserSessionError,
  type BrowserLaunchSettings,
} from "./browser/session"
import { lateWindowFailure, runBrowserStep, pageFacts, type BrowserStepContext } from "./browser/step"
import type { FOOTAGE_MIME } from "@shared/browser/footage_file"
import { capturePage } from "./browser/capture"
import { footageRecorder, type FootageRecorder } from "./browser/footage"
import { settle } from "./browser/settle"

/**
 * Workflow executor.
 *
 * Processes workflow nodes in graph order, resolves templates, executes HTTP requests,
 * evaluates assertions, handles delays and merge nodes, and writes field-level updates.
 * Emits `node.status` events for the renderer.
 */

// -------------------- Types --------------------

export interface WorkflowNode {
  readonly nodeId: string
  readonly type: "http-request" | "sse" | "websocket" | "grpc" | "browser" | "assertion" | "delay" | "merge" | "start" | "end" | "workflow"
  readonly label?: string | null
  readonly config?: Record<string, unknown>
}

export interface WorkflowEdge {
  readonly edgeId: string
  readonly source: string
  readonly target: string
  readonly sourceHandle?: string | null
  readonly targetHandle?: string | null
}

export interface WorkflowGraph {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
  readonly variables?: Readonly<Record<string, unknown>>
}

// -------------------- HTTP request config shapes --------------------
// Mirrors HTTPNodeDataSchema (shared/zod-schemas/HTTPNodeDataSchema.ts) — the
// panel writes this shape into node.config; the executor must consume it.

interface HttpAuthConfig {
  readonly type?: "none" | "bearer" | "basic" | "apiKey" | "oauth2" | "awsSigV4" | "digest" | "jwt"
  readonly bearer?: { readonly token?: string }
  readonly basic?: { readonly username?: string; readonly password?: string }
  readonly apiKey?: { readonly key?: string; readonly value?: string; readonly addTo?: "header" | "query" }
  readonly oauth2?: OAuth2AuthConfig
  readonly awsSigV4?: AwsSigV4AuthConfig
  readonly digest?: DigestAuthConfig
  readonly jwt?: JwtAuthConfig
}

/** How a request reaches the token endpoint: the node's own deadline, cancel and TLS settings. */
interface AuthRequestContext {
  readonly signal: AbortSignal | undefined
  readonly timeoutMs: number
  readonly sslVerify: boolean
  /** Skip the cached token: the last one was answered with a 401. */
  readonly forceRefresh: boolean
}

const SECRET_REFERENCE = /^\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/

/** The NAME of a whole `{{secrets.NAME}}` reference, the only form an auth secret field holds. */
function secretNameOf(reference: string | undefined): string | undefined {
  return reference ? SECRET_REFERENCE.exec(reference)?.[1] : undefined
}

interface FormDataEntryLike {
  readonly key: string
  readonly value: string
  readonly type: "text" | "file"
  readonly active?: boolean
}

interface FileUploadLike {
  readonly type: "path" | "base64" | "variable"
  readonly value: string
  readonly mimeType?: string
}

/** A target workflow as seen by a Call Workflow node — structural fields only, no run history. */
export interface ResolvedSubWorkflow {
  readonly name?: string | null
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
  readonly variables?: Readonly<Record<string, unknown>>
  readonly browser?: WorkflowBrowserSettings | undefined
}

/** The Call Workflow node's config, as the executor reads it. */
interface WorkflowCallConfig {
  readonly targetWorkflowId?: string | null
  readonly targetWorkflowName?: string | null
  readonly inputMapping?: Record<string, string>
  readonly outputMapping?: Record<string, string>
  readonly forEach?: WorkflowCallForEachConfig
}

/** The `forEach` slice of a Call Workflow node's config (see `WorkflowCallForEachSchema`). */
interface WorkflowCallForEachConfig {
  readonly items?: string
  readonly itemVariable?: string
  readonly indexVariable?: string
  readonly concurrency?: number
  readonly stopOnFailure?: boolean
}

/** One iteration's result, indexed by item position so concurrent runs stay ordered. */
interface ForEachIterationOutcome {
  readonly index: number
  readonly status: ExecutorOutput["status"]
  readonly output: ExecutorOutput
  readonly runId?: string
}

export interface ExecutorDeps {
  readonly clock: ClockProvider
  readonly rng: RngProvider
  readonly http: SafeHttp
  readonly functions: DynamicFunctions
  readonly baseUrl?: string
  readonly secrets?: Readonly<Record<string, string>>
  readonly environmentVariables?: Readonly<Record<string, unknown>>
  /**
   * Overrides every node's `contract` setting for the run (the CLI's
   * `--contract` flag). Absent: each node's own setting, defaulting to `fail`
   * when it has OpenAPI metadata and `off` otherwise.
   */
  readonly contract?: ContractMode
  /** The workflow this executor runs, which keys its snapshot baselines. Absent: snapshots cannot be stored. */
  readonly workflowId?: string
  /** Baseline storage for the `matchesSnapshot` operator. Undefined: that operator fails the rule. */
  readonly snapshots?: SnapshotStore
  /** Records every snapshot baseline again instead of comparing (the CLI's `--update-snapshots`). */
  readonly updateSnapshots?: boolean
  /** The data row of a data-driven run's iteration, read as `{{data.<column>}}`. */
  readonly data?: Readonly<Record<string, unknown>>
  readonly emitProgress?: (event: ExecutorProgressEvent) => void
  /**
   * The run's cookie jar: cookies a response sets are sent by later requests
   * of the same run. Absent: per executor. A Call Workflow child always shares
   * its caller's, so a login sub-workflow leaves the caller signed in.
   */
  readonly cookieJar?: CookieJar
  /** How this run starts its browser for `browser` nodes. Absent: headless, first installed of Chrome, Edge, Chromium. */
  readonly browser?: BrowserLaunchSettings
  /**
   * Why the run's browser settings cannot be used, when they conflict or are
   * unsupported on this machine. A run that reaches a browser-driving step is
   * refused before its first step.
   */
  readonly browserRefusal?: string
  /**
   * The run's browser. Absent: the executor makes its own and closes it when
   * the run ends. A Call Workflow child always shares its caller's, so a login
   * sub-workflow leaves the caller's page signed in. A caller that passes one
   * closes it itself (and can read the page after the run, see `stopBeforeNodeId`).
   */
  readonly browserSession?: BrowserSession
  /** Stores each browser step's screenshot and returns its artifact id. Absent: screenshots are not kept. */
  readonly saveArtifact?: (artifact: RunArtifactInput) => string | undefined
  /**
   * Stores a browser step's moving pictures for the run's video and returns their
   * artifact id, or undefined when the run has no room left. Absent: none are taken.
   */
  readonly saveFootage?: (nodeId: string, body: Buffer) => string | undefined
  /** OAuth 2.0 tokens fetched so far — shared across runs when the caller keeps one. Absent: per executor. */
  readonly oauthTokens?: OAuthTokenCache
  /** The run's masker, shared with the scheduler so a new token is masked without rebuilding. */
  readonly mask?: SecretMasker
  /** Adds a value the run obtained itself (an OAuth token) to what its masker scrubs. */
  readonly maskValue?: (value: string) => void
  /**
   * Every value the run's masker scrubs so far, read when a browser step masks
   * detail text before capping, masks the ARIA snapshot, or paints over a
   * screenshot. Absent: the run's secrets.
   */
  readonly maskedValues?: () => readonly string[]
  /** Reads a file a step sends, or refuses. Absent: the run may read none. */
  readonly readFile?: (file: string) => Promise<Buffer>
  /** Asked before these files, as the workflow names them, go to a destination; rejects when they may not. */
  readonly beforeSendingFiles?: (files: readonly string[], destination: string) => Promise<void>
  /** False on a load run, which keeps no single request: building the record would only slow it. */
  readonly recordRequests?: boolean
  /**
   * Secrets the caller holds that the run may never look up, such as one typed
   * into a workflow. Painted over in screenshots and kept out of footage, like
   * the run's own. Text is left to the caller to mask.
   */
  readonly hiddenOnPages?: readonly string[]
  /** Why a recorded browser step has no footage. Not part of its result, so it is stored nowhere. */
  readonly onFootageSkipped?: (runId: string, nodeId: string, reason: "secret_on_page" | "nothing_moved" | "limit") => void
  /** Writes a refreshed OAuth token set back to the secret it was read from. */
  readonly saveSecret?: (name: string, value: string) => Promise<void>
  /** Workspace-scoped workflow lookup for `type: "workflow"` nodes. Undefined disables the node type entirely. */
  readonly resolveWorkflow?: (workflowId: string) => ResolvedSubWorkflow | undefined
  /**
   * Persists a Call Workflow sub-execution as its own run row against the
   * target workflow, so the callee's History has something to investigate when
   * the call fails. `begin` returns the deps the child executor must use — its
   * progress is recorded against the child run, not the caller's. `finish` runs
   * exactly once per `begin`, with `undefined` when the sub-execution threw.
   * Undefined dep keeps the old inline-only behaviour (harness, CLI, tests).
   */
  readonly subRun?: {
    begin(workflowId: string): { readonly runId: string; readonly deps: ExecutorDeps }
    finish(runId: string, output: ExecutorOutput | undefined): void
  }
}

/** A file a run produced as evidence, such as a browser step's screenshot. */
export interface RunArtifactInput {
  readonly runId: string
  readonly nodeId: string
  readonly kind: "screenshot" | "footage"
  readonly mime: "image/jpeg" | typeof FOOTAGE_MIME
  readonly body: Buffer
}

const PLACEHOLDER_RE = /\{\{([^}]+)\}\}/g

/**
 * Substitute placeholders in a JSON template. A placeholder inside a string
 * literal (`"name": "{{variables.name}}"`) has its value JSON-string-escaped,
 * so a `"`, `\` or newline in a variable or secret cannot break the body. One
 * standing alone as a value (`"id": {{variables.id}}`) is inserted raw, so it
 * can supply a number or a boolean.
 *
 * Only the literal text between placeholders moves the in-string state: a
 * placeholder's own text (`{{randomChoice("a,b")}}`) never toggles it.
 */
function substituteJsonTemplate(text: string, resolve: (match: string, rawPath: string) => string): string {
  let out = ""
  let inString = false
  let escaped = false
  let last = 0
  for (const placeholder of text.matchAll(PLACEHOLDER_RE)) {
    const literal = text.slice(last, placeholder.index)
    for (const ch of literal) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = inString
      else if (ch === '"') inString = !inString
    }
    escaped = false
    const value = resolve(placeholder[0], placeholder[1]!)
    out += literal + (inString ? JSON.stringify(value).slice(1, -1) : value)
    last = placeholder.index + placeholder[0].length
  }
  return out + text.slice(last)
}

/**
 * The text a resolved placeholder becomes. An object or array is written as
 * JSON — in a JSON template a standalone placeholder then inserts it as a
 * value, and one inside a string literal gets the JSON text escaped — never
 * as `[object Object]`.
 */
function placeholderText(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)
}

/** `{{nodeId.response.body.id}}` split into the node id and the path into its result (`""` for the whole result). */
function splitNodePath(varPath: string): { readonly nodeId: string; readonly path: string } {
  const dot = varPath.indexOf(".")
  return dot === -1 ? { nodeId: varPath, path: "" } : { nodeId: varPath.slice(0, dot), path: varPath.slice(dot + 1) }
}

function hasJsonContentType(headers: Readonly<Record<string, string>>): boolean {
  return Object.entries(headers).some(([name, value]) => name.toLowerCase() === "content-type" && /\bjson\b/i.test(value))
}

/** Node types that ride the two-phase (Ready / Complete) stream-listener lifecycle. */
const STREAM_NODE_TYPES: ReadonlySet<string> = new Set(["sse", "websocket", "grpc"])

/** Node types whose result an assertion or merge branch can read as a response. */
const RESPONSE_NODE_TYPES: ReadonlySet<string> = new Set(["http-request", "sse", "websocket", "grpc"])

type KeyValueRows = ReadonlyArray<{ readonly key: string; readonly value: string; readonly active?: boolean }> | undefined

/** One WebSocket message a node sends after the handshake, as stored in its config. */
interface WebsocketOutboundConfig {
  readonly data: string
  readonly type?: "text" | "binary"
  readonly delayMs?: number
}

/** A gRPC call's fully resolved request, shared by the unary call and the server-streaming adapter. */
interface GrpcCall {
  readonly connection: GrpcConnection
  readonly source: GrpcSchemaSource
  readonly service: string
  readonly method: string
  readonly message: unknown
  readonly metadata: Readonly<Record<string, string>>
  readonly deadlineMs: number
  readonly target: string
  readonly rpc: string
  readonly unresolvedPlaceholders: readonly string[]
}

/** A stream node's request, ready to open: the adapter plus what the shared lifecycle needs around it. */
interface PreparedStream {
  readonly adapter: StreamAdapter
  /** Request facts echoed on the node result (gRPC adds `target` and `rpc`). */
  readonly request: { readonly method: string; readonly url: string; readonly [key: string]: unknown }
  readonly maxMessages: number
  readonly finishConditions: readonly StreamFinishCondition[]
  readonly extractors: Record<string, string> | undefined
  readonly unresolvedPlaceholders: readonly string[]
  /** Filled while the stream opens (SSE: the one stream that follows redirects). */
  readonly withheld?: WithheldLog
}

/** A readable cause for a stream failure: a blocked URL, a network error, or the error itself. */
function streamErrorText(error: unknown, url: string): string {
  return error instanceof SafeUrlError || error instanceof StreamHandshakeError
    ? error.message
    : (describeNetworkError(error, url) ?? String(error))
}

/**
 * Whether a node is driven by the two-phase stream lifecycle rather than a
 * single call. gRPC is both: a unary call is one result, a server-streaming
 * call is a stream, chosen by the node's `callType`.
 */
function isStreamNode(node: WorkflowNode): boolean {
  if (!STREAM_NODE_TYPES.has(node.type)) return false
  return node.type !== "grpc" || node.config?.["callType"] === "server-streaming"
}

function isResponseNodeType(type: string | undefined): boolean {
  return type !== undefined && RESPONSE_NODE_TYPES.has(type)
}

/** Why a browser step needs review before it can run, or null for any other node. */
function needsReviewReason(node: WorkflowNode): string | null {
  if (node.type !== "browser" || node.config?.["action"] !== "needs-review") return null
  const parsed = BrowserNeedsReviewReasonSchema.safeParse(node.config["reason"])
  return parsed.success ? parsed.data : "unknown"
}

/**
 * The body as text, or null when it is binary (stored base64). A textual
 * Content-Type (text/*, JSON, XML, form) is always text, decoded with its
 * declared charset or lossily as UTF-8; any other type is text only when it is
 * valid UTF-8. A sequence cut off by truncation is fine.
 */
function decodeBody(bytes: Buffer, contentType: string, truncated: boolean): string | null {
  const [mime = "", ...params] = contentType.toLowerCase().split(";").map((part) => part.trim())
  if (/^text\/|[/+](json|xml)$|^application\/x-www-form-urlencoded$/.test(mime)) {
    const charset = params.find((param) => param.startsWith("charset="))?.slice("charset=".length).replace(/"/g, "")
    let decoder: TextDecoder
    try {
      decoder = new TextDecoder(charset || "utf-8")
    } catch {
      decoder = new TextDecoder("utf-8")
    }
    return decoder.decode(bytes, { stream: truncated })
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated })
  } catch {
    return null
  }
}

function appendQueryParams(url: string, queryParams: Readonly<Record<string, string>>): string {
  if (Object.keys(queryParams).length === 0) return url
  const [base = url, existingQuery] = url.split("?")
  const params = new URLSearchParams(existingQuery ?? "")
  for (const [key, value] of Object.entries(queryParams)) params.set(key, value)
  return `${base}?${params.toString()}`
}

/** Internal terminal-node event. The scheduler persists it but never relays its body over progress transports. */
export interface NodeResultEvent {
  readonly kind: "node.result"
  readonly runId: string
  readonly nodeId: string
  readonly result: RunResult
}

export type ExecutorProgressEvent = RunEvent | NodeResultEvent

export interface ExecuteOptions {
  readonly runId?: string
  readonly startNodeIds?: readonly string[]
  readonly cancelSignal?: AbortSignal
  /** A rerun: what the source run already settled. `startNodeIds` are its entries. */
  readonly resume?: ResumeSeed
  /**
   * Run every node up to this one and stop there, without running it or
   * anything after it. With a caller-owned `browserSession`, the page is then
   * left as that node would find it.
   */
  readonly stopBeforeNodeId?: string
  /**
   * Run every node up to and including this one, then stop: nothing after it
   * runs. With a caller-owned `browserSession`, the page is then left as that
   * node left it.
   */
  readonly stopAfterNodeId?: string
}

/** How every refusal to read a rerun's seeded value starts; the scheduler passes it through to history. */
export const RERUN_REFUSED = "Not rerun:"

/**
 * What only run history reads off a node result. Symbols, so that no variable
 * path or placeholder of the workflow can reach them.
 */
const SENT = Symbol("sent")
const AUTH_QUERY = Symbol("authQuery")

export interface NodeResult {
  readonly status: string
  readonly statusCode?: number
  /** Configured `expectedStatus` echoed back so a matched negative test (e.g. a green 409) is legible in the run snapshot. */
  readonly expectedStatus?: number | readonly number[]
  readonly body?: unknown
  readonly headers?: Record<string, string>
  readonly duration?: number
  readonly error?: string
  readonly assertionOutcome?: "pass" | "fail"
  readonly message?: string
  readonly type?: string
  readonly response?: {
    readonly body: unknown
    readonly headers: Record<string, string>
    readonly statusCode: number
    /** gRPC only: the status code name (`OK`, `NOT_FOUND`), its message and the trailing metadata. */
    readonly status?: string
    readonly statusMessage?: string
    readonly trailers?: Record<string, string>
    /** The body is the first MAX_RESPONSE_BODY_BYTES bytes only. */
    readonly truncated?: boolean
    /** The body is not UTF-8 text and is stored base64-encoded. */
    readonly bodyEncoding?: "base64"
    /** Full body size, when known (always, unless truncated without an unencoded Content-Length). */
    readonly responseSizeBytes?: number
    /** Stream nodes: milliseconds from open to close. */
    readonly duration?: number
    /** SOAP only: the Fault that the answer holds. */
    readonly fault?: SoapFault
  }
  readonly mergedByOther?: boolean
  readonly startedAt?: string
  readonly completedAt?: string
  readonly secretRefs?: readonly string[]
  readonly unresolvedPlaceholders?: readonly string[]
  /** http-request: the cookies the request carried (names and source, never values). */
  readonly sentCookies?: readonly SentCookie[]
  /** http-request: the last request that went out, its credentials already hidden. */
  readonly [SENT]?: SentRequest
  /** Query parameters authentication added: run history keeps their names only. */
  readonly [AUTH_QUERY]?: readonly string[]
  /** What a redirect to another origin did not take along. Names only. */
  readonly redirectWarning?: string
  readonly assertionEvaluations?: readonly AssertionEvaluation[]
  readonly extractorOutcomes?: readonly ExtractorOutcome[]
  /** Every request a retrying http-request node sent; the rest of the result is the last one's. */
  readonly attempts?: readonly HttpAttempt[]
  /** What the node's pre-request and post-response scripts did, in the order they ran. */
  readonly scripts?: readonly ScriptOutcome[]
  /** A browser node's step: the page after it, compared values, and the evidence every executed step stores. */
  readonly browser?: BrowserStepResult
  /** Summary only — never the sub-workflow's raw per-node results, which would bypass the top-level redaction pass. */
  readonly subWorkflow?: {
    readonly workflowId: string
    /** The sub-execution's own run row, when one was persisted — the callee's History entry for this call. */
    readonly runId?: string
    readonly status: ExecutorOutput["status"]
    readonly nodeCount: number
    readonly failedNodeCount: number
    readonly outputVariableNames: readonly string[]
    readonly warningCount?: number
    readonly workflowName?: string
    /** Present only when the node ran with `forEach`: one entry per iteration, in item order. */
    readonly forEach?: {
      /** The number of items resolved (after the iteration cap). */
      readonly itemCount: number
      /** The number of iterations actually started — fewer than `itemCount` when the node stopped early or was cancelled. */
      readonly ranCount: number
      /** The number of iterations that failed. */
      readonly failedCount: number
      readonly iterations: readonly {
        readonly index: number
        readonly runId?: string
        readonly status: ExecutorOutput["status"]
      }[]
    }
  }
  readonly [key: string]: unknown
}

export interface ExecutorOutput {
  readonly caseName?: string
  /** `cancelled` whenever the run's cancel signal fired, whatever the nodes did before it. */
  readonly status: "passed" | "failed" | "cancelled"
  readonly startedAt: string
  readonly seed?: string
  readonly nodeStatuses: Readonly<Record<string, RunnerNodeStatus>>
  readonly extractedVariables: Readonly<Record<string, unknown>>
  readonly outputs: Readonly<Record<string, unknown>>
  readonly results: readonly RunResult[]
  readonly failedNodes: readonly string[]
  readonly failureMessage: string | null
}

type AssertionResponseSource =
  | { readonly state: "resolved"; readonly nodeId: string; readonly result: NodeResult }
  | { readonly state: "source-unavailable" | "ambiguous-source" }

/** Resolves `true` after `ms`, or `false` as soon as `signal` aborts (at once if it already has). */
function waitFor(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve(true)
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/** Headers of ordinary content negotiation, where a short secret such as `json` is just a word. */
const NEGOTIATION_HEADER = /^(accept|user-agent$|content-)/

/** What a node's redirects left behind, for its result: names and origins, never values. */
class WithheldLog {
  private readonly origins = new Map<string, Set<string>>()

  public readonly record = (name: string, origin: string): void => {
    this.origins.set(origin, (this.origins.get(origin) ?? new Set()).add(name))
  }

  public field(): Pick<NodeResult, "redirectWarning"> {
    if (this.origins.size === 0) return {}
    const [first, ...rest] = [...this.origins].map(([origin, names]) => ({ origin, names: [...names].join(", ") }))
    const others = rest.map(({ origin, names }) => `; to ${origin}: ${names}`).join("")
    return { redirectWarning: `Not sent to ${first!.origin} after a redirect to another origin: ${first!.names}${others}. Send the request to that address directly.` }
  }
}

/** Adds the node's cookie rows to the request's Cookie header, after any `Cookie` header row it already has. */
function addCookieRows(headers: Record<string, string>, cookies: Readonly<Record<string, string>>): void {
  if (Object.keys(cookies).length === 0) return
  const cookieHeader = Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join("; ")
  const existingCookie = headers["Cookie"] ?? headers["cookie"]
  headers["Cookie"] = existingCookie ? `${existingCookie}; ${cookieHeader}` : cookieHeader
}

/**
 * The cookie names one request attempt sent, over every hop and a Digest
 * answer: a name the request itself sent on any hop is `node` (it beats the
 * jar's), else `jar`. Names only, never values.
 */
class SentCookieLog {
  private readonly sources = new Map<string, SentCookie["source"]>()

  public readonly record = (cookies: readonly SentCookie[]): void => {
    for (const { name, source } of cookies) {
      if (this.sources.get(name) !== "node") this.sources.set(name, source)
    }
  }

  public field(): Pick<NodeResult, "sentCookies"> {
    return { sentCookies: [...this.sources].map(([name, source]) => ({ name, source })) }
  }
}

/** One attempt as `attempts` lists it. */
function toHttpAttempt(attempt: NodeResult): HttpAttempt {
  return {
    ...(attempt.statusCode !== undefined ? { statusCode: attempt.statusCode } : {}),
    duration: Math.max(0, Math.round(attempt.duration ?? 0)),
    ...(typeof attempt.error === "string" ? { error: attempt.error } : {}),
  }
}

/** The node's error once the last attempt failed; `hasCondition` is whether `until` set the bar. */
function retryExhaustedError(attempt: NodeResult, attemptCount: number, hasCondition: boolean): string {
  const verdict = hasCondition ? "Condition not met" : "Failed"
  const cause = attempt.error ?? (hasCondition ? undefined : `HTTP ${attempt.statusCode}`)
  return `${verdict} after ${attemptCount} attempts${cause ? `: ${cause}` : ""}`
}

/** The wait after attempt number `attempt` (1-based): `intervalMs`, doubled per attempt when exponential, capped by `maxIntervalMs`. */
export function retryDelayMs(retry: HttpRetryConfig, attempt: number): number {
  const base = retry.backoff === "exponential" ? retry.intervalMs * 2 ** (attempt - 1) : retry.intervalMs
  return Math.min(base, retry.maxIntervalMs ?? Number.POSITIVE_INFINITY)
}

/** Refusal message for a workflow graph with a cycle, naming the nodes around it. */
function cycleRefusalMessage(names: readonly string[]): string {
  return `Workflow contains a cycle: ${[...names, names[0] ?? ""].join(" → ")}`
}

/** Refusal message for browser steps on parallel branches, which would share one page and interleave. */
function parallelBrowserRefusalMessage(names: readonly string[]): string {
  return `${BROWSER_STEP_PREFIX} these nodes drive the run's page but are on parallel branches, ` +
    `so their steps would interleave: ${names.join(", ")}; chain them one after another`
}

/** Refusal message for browser steps the recorder could not capture. */
function needsReviewRefusalMessage(steps: readonly { readonly label: string; readonly reason: string }[]): string {
  const listed = steps.map(({ label, reason }) => `${label} (${reason})`).join(", ")
  return `${BROWSER_STEP_PREFIX} needs review: ${listed}; repair or delete it`
}

/**
 * The failure message for a JSON-RPC response that carries an `error` member,
 * or `undefined` when it does not. Per JSON-RPC 2.0 the error is an object
 * with a `code` and a `message`; both are read leniently so a malformed error
 * still fails the node rather than passing through.
 */
/** The node's failure message for a SOAP Fault: its code and reason, whichever the version supplied. */
function soapFaultText(fault: SoapFault): string {
  const code = fault.code === undefined ? "" : ` ${fault.code}`
  const reason = fault.reason === undefined ? "" : `: ${fault.reason}`
  return `SOAP Fault${code}${reason}`
}

function jsonRpcErrorFailure(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined
  const record = body as Record<string, unknown>
  if (!("error" in record)) return undefined
  const error = record["error"]
  if (typeof error !== "object" || error === null || Array.isArray(error)) return "JSON-RPC error"
  const { code, message } = error as Record<string, unknown>
  const codeText = code === undefined ? "" : ` ${String(code)}`
  const messageText =
    message === undefined || message === "" ? "" : `: ${typeof message === "string" ? message : JSON.stringify(message)}`
  return `JSON-RPC error${codeText}${messageText}`
}

// -------------------- Internal sentinel --------------------

class StopBranch extends Error {
  public constructor(message: string) {
    super(message)
    this.name = "StopBranch"
  }
}

// -------------------- Executor --------------------


export class WorkflowExecutor {
  private readonly results = new Map<string, NodeResult>()
  private readonly workflowVariables: Record<string, unknown> = {}
  private readonly environmentVariables: Record<string, unknown>
  private readonly nodeStatuses = new Map<string, RunnerNodeStatus>()
  private readonly failedNodes = new Set<string>()
  private hasFailures = false
  private firstErrorMessage: string | null = null
  private readonly branchResults = new Map<string, ReadonlyArray<readonly [string, NodeResult]>>()
  private currentBranchContext: ReadonlyArray<readonly [string, NodeResult]> = []
  private readonly mergeCompleted = new Set<string>()
  /**
   * One traversal per node per run, keyed by node id. The handle resolves with
   * that traversal's outcome (never rejects) so a second path into the node can
   * join it. See `executeFromNode`.
   */
  private readonly nodeRuns = new Map<string, Promise<unknown>>()
  /** Background stream consumers which own connections after the Ready path has started. */
  private readonly streamListeners = new Map<string, AbortController>()
  private readonly streamTasks = new Set<Promise<void>>()
  private workflowNodes = new Map<string, WorkflowNode>()
  private activeRunId = "harness"
  private cancelSignal: AbortSignal | undefined
  // Set by a parent executor on a child it creates for a Call Workflow node.
  // Bounds recursion regardless of write-time cycle validation — a cycle
  // introduced by editing the target workflow after the caller was saved
  // still can't hang or stack-overflow a run.
  private callDepth = 0
  private static readonly MAX_CALL_DEPTH = 8
  /** The next JSON-RPC request id, incremented per request within a run. */
  private rpcId = 0
  private readonly oauthTokens: OAuthTokenCache
  private readonly cookieJar: CookieJar
  /** The run's browser; launched by the first `browser` node, so a run without one never starts it. */
  private readonly browserSession: BrowserSession
  /** Whether this executor made `browserSession`, and so closes it when the run ends. */
  private readonly ownsBrowserSession: boolean
  /** Set by `stopBeforeNodeId`: the run stops before this node. */
  private stopBeforeNodeId: string | undefined
  /** Set by `stopAfterNodeId`: the run stops once this node has run. */
  private stopAfterNodeId: string | undefined
  /** The run got to its stop node: before it, or once it had run. */
  private stopReached = false
  /** Loaded on the first rule that needs it (see `prepareRules`); `matches` and `matchesSchema` are synchronous after that. */
  private regex: RegexSandbox | null = null
  /** Compiled "matchesSchema" schemas, keyed by the configured value: a polling node compiles its schema once. */
  private readonly schemaValidators = new Map<unknown, Validator>()
  /** On a rerun, the nodes it executes; every other node holds the source run's result. */
  private resumeScope: ReadonlySet<string> | null = null
  /** Nodes whose result was seeded from the source run rather than produced here. */
  private readonly seededNodeIds = new Set<string>()
  /** Source-run variables that were stored masked, so were not seeded. */
  private readonly maskedSeedVariables = new Set<string>()
  /** On a rerun, the nodes it starts at. */
  private resumeEntryIds: ReadonlySet<string> = new Set()
  /**
   * `{{prev}}` for the node executing in this async context: a rerun entry's
   * seeded predecessor (`null` when it has none, see `seededPrev`); `undefined`
   * for every other node, which reads the latest result.
   */
  private readonly entryPrev = new AsyncLocalStorage<readonly [string, NodeResult] | null | undefined>()

  public constructor(private readonly deps: ExecutorDeps) {
    this.environmentVariables = { ...(deps.environmentVariables ?? {}) }
    this.oauthTokens = deps.oauthTokens ?? new Map()
    this.cookieJar = deps.cookieJar ?? new CookieJar()
    this.ownsBrowserSession = deps.browserSession === undefined
    this.browserSession = deps.browserSession ?? new BrowserSession(deps.browser ?? { headless: true })
  }

  private maskerInstance: SecretMasker | undefined

  private get masker(): SecretMasker {
    return (this.maskerInstance ??= this.deps.mask ?? createSecretMasker(this.maskedValues()))
  }

  private maskedValues(): readonly string[] {
    return this.deps.maskedValues?.() ?? Object.values(this.deps.secrets ?? {})
  }

  private maskValue(value: string): void {
    if (this.deps.maskValue !== undefined) this.deps.maskValue(value)
    else this.masker.add(value)
  }

  /** `text` masked, then cut: cut first, half a secret would be left at the end, which the run's masker cannot recognize. */
  private maskThenCut(text: string, maxChars: number): string {
    return this.masker(text).slice(0, maxChars)
  }

  public async executeWorkflow(
    workflow: WorkflowGraph,
    options: ExecuteOptions = {},
    caseName?: string,
    seed?: string,
  ): Promise<ExecutorOutput> {
    const startedAt = this.deps.clock.isoNow()
    this.activeRunId = options.runId ?? "harness"
    this.cancelSignal = options.cancelSignal
    this.stopBeforeNodeId = options.stopBeforeNodeId
    this.stopAfterNodeId = options.stopAfterNodeId
    this.stopReached = false

    if (workflow.variables) {
      for (const [key, value] of Object.entries(workflow.variables)) {
        this.workflowVariables[key] = value
      }
    }

    this.hasFailures = false
    this.firstErrorMessage = null

    const nodes = new Map<string, WorkflowNode>()
    for (const node of workflow.nodes) {
      nodes.set(node.nodeId, node)
    }
    this.workflowNodes = nodes
    const edges = workflow.edges

    // Per-run: a handle left over from a previous run would make every node on
    // that path look already-executed.
    this.nodeRuns.clear()
    this.streamListeners.clear()
    this.streamTasks.clear()
    this.rpcId = 0
    if (options.resume) this.seedResume(options.resume, nodes, edges)

    // Workflows have no loops: a cycle would send its requests until something
    // gave out. The canvas refuses to draw one, and a graph that has one anyway
    // (edited over MCP or in the JSON editor) fails here before any request.
    const cycle = findCycles(successorMap(edges))[0]
    if (cycle) {
      this.refuseBeforeRun(cycle, nodes, cycleRefusalMessage)
      return this.buildOutput(caseName, startedAt, seed, "failed")
    }

    // Browser steps of a run share one page (a Call Workflow child included),
    // so they must form one ordered chain. Two of them on parallel branches
    // would interleave — A navigates, B navigates, A fills on B's page — and
    // the run's outcome would depend on timing. Refuse before any node runs;
    // the analyzer reports the same graph as `browser_parallel_branches`.
    if (workflow.nodes.some((node) => node.type === "browser" || node.type === "workflow")) {
      const parallelNodeIds = browserParallelNodeIds(workflow.nodes, edges, (node) => this.drivesBrowser(node))
      if (parallelNodeIds.length > 0) {
        this.refuseBeforeRun(parallelNodeIds, nodes, parallelBrowserRefusalMessage)
        return this.buildOutput(caseName, startedAt, seed, "failed")
      }
    }

    let entryNodeIds: string[] = []
    if (options.startNodeIds && options.startNodeIds.length > 0) {
      entryNodeIds = options.startNodeIds.filter((id) => nodes.has(id))
    }
    if (entryNodeIds.length === 0) {
      const startNode = workflow.nodes.find((n) => n.type === "start")
      if (!startNode) {
        return this.buildOutput(caseName, startedAt, seed, "failed")
      }
      entryNodeIds = [startNode.nodeId]
    }
    this.resumeEntryIds = new Set(options.resume ? entryNodeIds : [])

    // A browser step the recorder could not capture cannot run: its interaction
    // was never recorded, so replay would have to guess. Refuse the whole run
    // before any node executes, whichever node's `continueOnFail` is set. Only
    // nodes this run would actually reach are checked, so a replay that stops
    // before the gap still replays the earlier steps, and a rerun from a later
    // node leaves the needs-review step seeded.
    const scheduled = new Set<string>()
    const pending = [...entryNodeIds]
    while (pending.length > 0) {
      const id = pending.pop()!
      if (scheduled.has(id) || id === this.stopBeforeNodeId) continue
      const node = nodes.get(id)
      if (node === undefined) continue
      scheduled.add(id)
      if (id === this.stopAfterNodeId) continue
      for (const edge of edges) {
        if (edge.source === id) pending.push(edge.target)
      }
    }
    const needsReviewSteps: Array<{ readonly nodeId: string; readonly label: string; readonly reason: string }> = []
    for (const id of [...scheduled].sort()) {
      const node = nodes.get(id)
      if (node === undefined) continue
      const reason = needsReviewReason(node)
      if (reason !== null) needsReviewSteps.push({ nodeId: id, label: node.label || id, reason })
    }
    if (needsReviewSteps.length > 0) {
      this.refuseBeforeRun(
        needsReviewSteps.map((step) => step.nodeId),
        nodes,
        () => needsReviewRefusalMessage(needsReviewSteps),
      )
      return this.buildOutput(caseName, startedAt, seed, "failed")
    }

    if (this.deps.browserRefusal !== undefined) {
      const browserNodeIds = [...scheduled].filter((id) => {
        const node = nodes.get(id)
        return node !== undefined && this.drivesBrowser(node)
      })
      if (browserNodeIds.length > 0) {
        this.refuseBeforeRun(
          browserNodeIds.sort(),
          nodes,
          () => `${BROWSER_STEP_PREFIX} ${this.deps.browserRefusal}`,
        )
        return this.buildOutput(caseName, startedAt, seed, "failed")
      }
    }

    if (options.cancelSignal?.aborted) {
      return this.buildOutput(caseName, startedAt, seed, "failed")
    }

    try {
      if (entryNodeIds.length === 1) {
        await this.executeFromNode(entryNodeIds[0]!, nodes, edges, options.cancelSignal)
      } else {
        const tasks = entryNodeIds.map((id) =>
          this.executeFromNode(id, nodes, edges, options.cancelSignal),
        )
        const settled = await Promise.allSettled(tasks)
        for (const result of settled) {
          if (result.status === "rejected" && !(result.reason instanceof StopBranch)) {
            this.hasFailures = true
            if (!this.firstErrorMessage) {
              this.firstErrorMessage = String(result.reason)
            }
            throw result.reason
          }
        }
      }

      await this.waitForStreamTasks()
      this.failUnreachedStop(nodes, options.cancelSignal)
      const finalStatus: "passed" | "failed" = this.hasFailures ? "failed" : "passed"
      return this.buildOutput(caseName, startedAt, seed, finalStatus)
    } catch (error) {
      if (error instanceof StopBranch) {
        // The Ready branch can fail while a stream consumer is still running.
        // Settle those consumers before snapshotting the run so no completed
        // run can retain a running stream node or omit its terminal result.
        this.abortStreamListeners()
        await this.waitForStreamTasks()
        return this.buildOutput(caseName, startedAt, seed, "failed")
      }
      throw error
    } finally {
      // A trigger-path failure, cancellation, or executor exception must not
      // leave a stream alive. Successful runs have already waited above, so
      // this is a no-op in the normal case.
      this.abortStreamListeners()
      await this.waitForStreamTasks()
      // Same for the browser: a failed, cancelled or crashed run never leaves one open.
      if (this.ownsBrowserSession) await this.browserSession.close()
    }
  }

  /**
   * Lay down what the source run of a rerun settled: the results of every node
   * outside the scope (see core/runner/resume.ts), and the branches each such
   * merge joined, which `{{prev[i]...}}` reads after it. Seeded results are
   * read like any other but never reported as this run's.
   */
  private seedResume(seed: ResumeSeed, nodes: ReadonlyMap<string, WorkflowNode>, edges: readonly WorkflowEdge[]): void {
    this.resumeScope = seed.scope
    for (const name of seed.maskedVariables) this.maskedSeedVariables.add(name)
    for (const stored of seed.results) {
      const node = nodes.get(stored.nodeId)
      if (!node || seed.scope.has(stored.nodeId)) continue
      this.results.set(stored.nodeId, seededNodeResult(stored, node.type))
      this.seededNodeIds.add(stored.nodeId)
    }
    for (const id of this.seededNodeIds) {
      if (nodes.get(id)?.type === "merge") this.branchResults.set(id, this.mergeBranchResults(id, edges))
    }
  }

  /**
   * The result a rerun entry's `{{prev}}` reads. In a normal run a node starts
   * as its first predecessor lands, so the latest result is that
   * predecessor's. An entry starts with every seeded result laid down in the
   * source run's completion order, where the latest may be on another branch:
   * it reads instead its predecessor that completed first in the source run.
   */
  private seededPrev(nodeId: string, edges: readonly WorkflowEdge[]): readonly [string, NodeResult] | null {
    const predecessors = new Set(edges.filter((e) => e.target === nodeId).map((e) => e.source))
    return [...this.results.entries()].find(([id]) => predecessors.has(id)) ?? null
  }

  // -------------------- Node execution --------------------

  /**
   * Record that `nodeId` failed and stop the branch.
   *
   * Shared by every call site that catches a node's own error and a
   * downstream one propagating through it, so the bookkeeping — first error
   * message, failed-node set — stays in one place. A node that may continue
   * past its own failure (`config.continueOnFail`) never throws to here.
   * Rethrows `StopBranch` (a signal, not a failure) without recording it.
   */
  private recordNodeFailure(nodeId: string, error: unknown): never {
    if (error instanceof StopBranch) throw error
    this.hasFailures = true
    this.failedNodes.add(nodeId)
    if (!this.firstErrorMessage) {
      this.firstErrorMessage = String(error)
    }
    throw error
  }

  /**
   * Refuse a run before any node executes: record the refusal on every node
   * that caused it, with an error result so reports and agents show the reason
   * instead of a generic "Node failed".
   */
  private refuseBeforeRun(
    nodeIds: readonly string[],
    nodes: ReadonlyMap<string, WorkflowNode>,
    messageFor: (names: readonly string[]) => string,
  ): void {
    const names = nodeIds.map((id) => nodes.get(id)?.label || id)
    const message = messageFor(names)
    this.hasFailures = true
    this.firstErrorMessage = message
    for (const id of nodeIds) {
      const result: NodeResult = { status: "error", duration: 0, error: message }
      this.results.set(id, result)
      this.failedNodes.add(id)
      this.updateNodeStatus(id, "failed", result)
    }
  }

  /**
   * Fail a run that was to stop at a node and never got there: nothing that ran
   * leads to it (a step Start does not lead to, a branch not taken, a frame).
   * Passing would hand over the page wherever the run happened to end, as if it
   * were the page that node finds or leaves. A run that failed already, or was
   * cancelled, says so itself.
   */
  private failUnreachedStop(nodes: ReadonlyMap<string, WorkflowNode>, cancelSignal: AbortSignal | undefined): void {
    const stopAt = this.stopBeforeNodeId ?? this.stopAfterNodeId
    if (stopAt === undefined || this.stopReached || this.hasFailures || cancelSignal?.aborted) return
    this.hasFailures = true
    const name = nodes.get(stopAt)?.label || stopAt
    this.firstErrorMessage = `The run ended without reaching ${name}, where it was to stop: nothing that ran leads to it`
  }

  /**
   * Wait for a traversal already in flight for `nodeId`, if one exists.
   *
   * Resolves `true` once the caller should stop (someone else is already
   * handling this node); `false` means no traversal is running and the caller
   * must start one.
   */
  private async joinInFlightRun(nodeId: string): Promise<boolean> {
    const inFlight = this.nodeRuns.get(nodeId)
    if (!inFlight) return false
    const outcome = await inFlight
    if (outcome instanceof StopBranch) throw outcome
    return true
  }

  /**
   * Enter a node from one incoming path, running it at most once per run.
   *
   * Traversal walks every edge, so a node that two paths converge on used to be
   * executed once per path — for an http-request node that means the request is
   * genuinely sent twice, and the canvas shows the node go running → failed →
   * running → failed (`video/apiweave 4.mp4`, t=13.7–14.4s). `merge` was the
   * only node type immune, because it carries its own `mergeCompleted` guard.
   *
   * The second arrival joins the first instead of starting a second one: it
   * waits for that subtree to finish and returns without traversing further,
   * which is also what stops the *downstream* being walked twice. `StopBranch`
   * propagates, because a stopped branch is stopped for whoever is standing in
   * it; any other failure is already recorded on `failedNodes` by the first
   * arrival and is not re-reported here.
   *
   * `merge` keeps its own guard rather than this one — it has to be entered by
   * each branch in order to know its predecessors have landed.
   */
  private async executeFromNode(
    nodeId: string,
    nodes: Map<string, WorkflowNode>,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<void> {
    const node = nodes.get(nodeId)
    if (!node) return
    if (cancelSignal?.aborted) return
    if (nodeId === this.stopBeforeNodeId) {
      this.stopReached = true
      return
    }

    if (node.type === "merge" || node.type === "start") {
      return this.traverseFromNode(node, nodes, edges, cancelSignal)
    }

    if (await this.joinInFlightRun(nodeId)) return

    // Resolved with the outcome rather than rejected: nothing is guaranteed to
    // await this handle, and a rejected promise nobody awaits is an unhandled
    // rejection.
    let settle!: (outcome: unknown) => void
    this.nodeRuns.set(nodeId, new Promise<unknown>((resolve) => { settle = resolve }))

    let outcome: unknown = null
    try {
      await this.traverseFromNode(node, nodes, edges, cancelSignal)
    } catch (error) {
      outcome = error
      throw error
    } finally {
      // In `finally` because the traversal returns early on several paths, and
      // a handle left pending would hang every other path into this node.
      settle(outcome)
    }
  }

  // fallow-ignore-next-line complexity -- this is the pre-existing single-node traversal body (node exec, assertion routing, branch fan-out/fan-in), lifted out of the old executeFromNode by the run-dedup guard above it rather than newly written; splitting the traversal engine itself is a separate effort from that guard
  private async traverseFromNode(
    node: WorkflowNode,
    nodes: Map<string, WorkflowNode>,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<void> {
    const nodeId = node.nodeId

    // Set branch context if predecessor is a merge
    const incomingEdges = edges.filter((e) => e.target === nodeId)
    if (incomingEdges.length > 0) {
      for (const edge of incomingEdges) {
        const predId = edge.source
        const predBranches = this.branchResults.get(predId)
        if (predBranches) {
          const nextEdgesFromNode = edges.filter((e) => e.source === nodeId)
          if (nextEdgesFromNode.length > 1) {
            this.currentBranchContext = predBranches
          } else {
            this.currentBranchContext = []
          }
          break
        }
      }
    }

    // Run every node in its own `entryPrev` context, so one an entry's SSE
    // consumer reaches does not inherit the entry's.
    const prev = this.resumeEntryIds.has(nodeId) ? this.seededPrev(nodeId, edges) : undefined

    // A stream node has two phases. The Ready path continues after its
    // handshake; its Complete path is scheduled by the background consumer when
    // it closes.
    if (isStreamNode(node)) {
      const ready = await this.entryPrev.run(prev, () => this.startStreamListener(node, nodes, edges, cancelSignal))
      if (!ready) return
    // Execute node (skip start)
    } else if (node.type !== "start") {
      try {
        const nodeExecResult = await this.entryPrev.run(prev, () => this.executeNode(node, edges, cancelSignal))
        if (nodeExecResult !== null && nodeExecResult.shouldContinue === false) {
          return
        }
      } catch (error) {
        this.recordNodeFailure(nodeId, error)
      }
    } else {
      this.updateNodeStatus(nodeId, "passed")
    }
    if (nodeId === this.stopAfterNodeId) {
      this.stopReached = true
      return
    }
    if (cancelSignal?.aborted) return

    // Find next nodes
    let nextEdges = edges.filter((e) => e.source === nodeId)
    if (isStreamNode(node)) {
      nextEdges = nextEdges.filter((edge) => edge.sourceHandle === "ready")
    }
    if (nextEdges.length === 0) return

    // Assertion routing
    if (node.type === "assertion" && this.results.has(nodeId)) {
      const assertionResult = this.results.get(nodeId)!
      const outcome = assertionResult.assertionOutcome ?? "pass"
      const assertionContinueOnFail =
        typeof node.config?.["continueOnFail"] === "boolean"
          ? node.config["continueOnFail"]
          : false

      const handleEdges = nextEdges.filter((e) => e.sourceHandle === "pass" || e.sourceHandle === "fail")
      const legacyEdges = nextEdges.filter((e) => !e.sourceHandle)

      if (handleEdges.length > 0) {
        const matching = handleEdges.filter((e) => e.sourceHandle === outcome)
        if (matching.length > 0) {
          nextEdges = matching
        } else {
          if (outcome === "fail") {
            this.hasFailures = true
            this.failedNodes.add(nodeId)
          }
          return
        }
      } else if (legacyEdges.length > 0) {
        if (outcome === "fail") {
          this.hasFailures = true
          this.failedNodes.add(nodeId)
          if (!assertionContinueOnFail) {
            const errorMsg = assertionResult.message ?? "Assertion failed"
            throw new StopBranch(errorMsg)
          }
        }
        nextEdges = legacyEdges
      }
    }

    // Branching
    if (nextEdges.length > 1) {
      if (node.type !== "merge") {
        this.currentBranchContext = []
      }

      const tasks: Promise<void>[] = []
      for (const edge of nextEdges) {
        const nextNodeId = edge.target
        const nextNode = nodes.get(nextNodeId)
        if (nextNode) {
          if (nextNode.type === "end") {
            this.updateNodeStatus(nextNodeId, "passed")
          } else {
            tasks.push(this.executeBranch(nextNodeId, nodes, edges, cancelSignal))
          }
        }
      }

      if (tasks.length > 0) {
        const settled = await Promise.allSettled(tasks)
        const failedCount = settled.filter(
          (r) => r.status === "rejected" && !(r.reason instanceof StopBranch),
        ).length

        if (failedCount > 0) {
          for (let i = 0; i < settled.length; i++) {
            const r = settled[i]!
            if (r.status === "rejected" && !(r.reason instanceof StopBranch)) {
              const branchNodeId = nextEdges[i]!.target
              this.hasFailures = true
              this.failedNodes.add(branchNodeId)
              if (!this.firstErrorMessage) {
                this.firstErrorMessage = String(r.reason)
              }
            }
          }
        }

        if (failedCount > 0 && failedCount === tasks.length) {
          throw new Error(`All ${tasks.length} branches failed`)
        }
      }
    } else {
      const edge = nextEdges[0]!
      const nextNodeId = edge.target
      const nextNode = nodes.get(nextNodeId)
      if (nextNode) {
        if (nextNode.type === "end") {
          this.updateNodeStatus(nextNodeId, "passed")
        } else {
          try {
            await this.executeFromNode(nextNodeId, nodes, edges, cancelSignal)
          } catch (error) {
            this.recordNodeFailure(nextNodeId, error)
          }
        }
      }
    }
  }

  private async executeBranch(
    nodeId: string,
    nodes: Map<string, WorkflowNode>,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<void> {
    await this.executeFromNode(nodeId, nodes, edges, cancelSignal)
  }

  private async executeNode(
    node: WorkflowNode,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<{ shouldContinue: boolean } | null> {
    const nodeId = node.nodeId
    const nodeType = node.type
    // Failure handling is per node: its own `continueOnFail` (http-request,
    // delay and merge all expose one; assertions read theirs in
    // `traverseFromNode`). There is no workflow-level default.
    const effectiveContinueOnFail =
      typeof node.config?.["continueOnFail"] === "boolean" ? (node.config["continueOnFail"] as boolean) : false

    this.updateNodeStatus(nodeId, "running")
    // Stamp the node's execution window on the injected clock so the run
    // timeline/waterfall can place bars on an absolute run timeline.
    const nodeStartedAt = this.deps.clock.isoNow()
    const secretRefs = collectSecretRefs(node.config)

    try {
      let result: NodeResult

      if (nodeType === "http-request") {
        result = await this.executeHttpRequestNode(node, cancelSignal)
      } else if (nodeType === "grpc") {
        result = await this.executeGrpc(node, cancelSignal)
      } else if (nodeType === "browser") {
        result = await this.executeBrowser(node, cancelSignal)
      } else if (nodeType === "delay") {
        result = await this.executeDelay(node, cancelSignal)
      } else if (nodeType === "assertion") {
        result = await this.executeAssertion(node, edges)
      } else if (nodeType === "merge") {
        result = await this.executeMerge(node, edges, cancelSignal)
      } else if (nodeType === "workflow") {
        result = await this.executeCallWorkflow(node, cancelSignal)
      } else {
        result = { status: "skipped", message: `Unknown node type: ${nodeType}` }
      }

      // A node the cancel cut short is neither passed nor failed: it never got
      // to finish. One that finished before the cancel landed keeps its result.
      if (cancelSignal?.aborted && result.status !== "success" && result.status !== "redirect") {
        this.recordCancelledNode(nodeId, { ...result, type: nodeType, startedAt: nodeStartedAt, secretRefs })
        return { shouldContinue: false }
      }

      // Determine execution status
      let executionStatus = result.status ?? "success"
      if (executionStatus === "client_error" || executionStatus === "server_error" || executionStatus === "error") {
        executionStatus = "error"
        this.hasFailures = true
        this.failedNodes.add(nodeId)
      } else if (executionStatus === "redirect") {
        executionStatus = "warning"
      } else if (executionStatus === "failed" && nodeType === "assertion") {
        executionStatus = "error"
        this.hasFailures = true
        this.failedNodes.add(nodeId)
        if (!this.firstErrorMessage) this.firstErrorMessage = result.message ?? "Assertion failed"
      }

      // A branch that arrives at a merge already completed by another branch
      // marked it running on the way in. Restore the status the branch that
      // merged recorded — its result is already stored and emitted, so pass
      // none here, or the run would record the merge node twice — and this
      // branch goes no further.
      if (result.mergedByOther) {
        const merged = this.results.get(nodeId)
        if (merged !== undefined) {
          const mergedStatus: RunnerNodeStatus =
            merged.status === "success" || merged.status === "warning" ? "passed" : "failed"
          this.updateNodeStatus(nodeId, mergedStatus)
        }
        return { shouldContinue: false }
      }

      // Update node status
      const mappedStatus: RunnerNodeStatus = executionStatus === "success" || executionStatus === "warning" ? "passed" : "failed"
      const nodeCompletedAt = this.deps.clock.isoNow()
      result = { ...result, type: nodeType, startedAt: nodeStartedAt, completedAt: nodeCompletedAt, secretRefs }
      this.results.set(nodeId, result)
      this.updateNodeStatus(nodeId, mappedStatus, result)

      // Handle failures
      if (executionStatus === "error" && nodeType !== "assertion" && !effectiveContinueOnFail) {
        const errorMsg = (result.error as string | undefined) ?? `Node ${nodeId} failed`
        this.hasFailures = true
        this.failedNodes.add(nodeId)
        if (!this.firstErrorMessage) this.firstErrorMessage = `Node ${nodeId} failed`
        throw new StopBranch(errorMsg)
      }

      return { shouldContinue: true }
    } catch (error) {
      if (error instanceof StopBranch) throw error
      if (cancelSignal?.aborted) {
        this.recordCancelledNode(nodeId, { status: "cancelled", type: nodeType, startedAt: nodeStartedAt, secretRefs })
        return { shouldContinue: false }
      }
      const errorResult: NodeResult = {
        status: "error",
        error: String(error),
        startedAt: nodeStartedAt,
        completedAt: this.deps.clock.isoNow(),
        secretRefs,
      }
      this.updateNodeStatus(nodeId, "failed", errorResult)
      this.results.set(nodeId, errorResult)
      this.failedNodes.add(nodeId)
      this.hasFailures = true
      if (!this.firstErrorMessage) this.firstErrorMessage = `Node ${nodeId} failed`
      if (!effectiveContinueOnFail) throw new StopBranch(errorResult.error ?? `Node ${nodeId} failed`)
      throw error
    }
  }

  /**
   * Record a node the run's cancel cut short. `skipped` is the node vocabulary
   * for "did not run to completion, and is not a failure" — the run itself is
   * what carries `cancelled`. The caller stops the branch without failing it.
   */
  private recordCancelledNode(nodeId: string, result: NodeResult): NodeResult {
    const cancelled: NodeResult = { ...result, status: "cancelled", completedAt: this.deps.clock.isoNow() }
    this.results.set(nodeId, cancelled)
    this.updateNodeStatus(nodeId, "skipped", cancelled)
    return cancelled
  }

  // -------------------- Browser --------------------

  /**
   * One step on the run's page. The step module never throws for a failure of
   * the step itself; what lands here is a browser that could not start or
   * died under the step. Cancelling the run closes the browser, which ends the
   * Playwright call in flight.
   */
  private async executeBrowser(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const parsed = BrowserNodeDataSchema.safeParse(node.config ?? {})
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join(".") ?? ""
      return { status: "error", duration: 0, error: `${BROWSER_STEP_PREFIX} the step's configuration is invalid${field ? ` at ${field}` : ""}` }
    }
    const config = parsed.data
    const context: BrowserStepContext = {
      resolve: (text, allowSecrets) => this.substituteVariables(text, { allowSecrets }),
      assertHostAllowed: (host) => this.deps.http.assertHostAllowed(host),
      maskValue: (value) => this.maskValue(value),
      mask: (text) => this.masker(text),
      regexTest: async (pattern, text) => {
        this.regex ??= await RegexSandbox.load()
        return this.regex.test(pattern, text)
      },
      setVariable: (name, value) => {
        this.workflowVariables[name] = value
      },
    }
    const startTime = Date.now()
    const closeOnCancel = (): void => {
      void this.browserSession.close()
    }
    cancelSignal?.addEventListener("abort", closeOnCancel, { once: true })
    try {
      return await this.browserSession.run(async (pages): Promise<NodeResult> => {
        const { page } = pages
        const recorder: FootageRecorder | null = this.deps.saveFootage === undefined ? null : await footageRecorder(page)
        await recorder?.begin(this.hiddenOnPages())
        let outcome = await runBrowserStep(pages, config, context)
        // A proxy failure only explains a navigation that already failed with
        // one of its network codes; it never fails a step on its own.
        const explanation = outcome.passed ? undefined : this.browserSession.proxyFailure(outcome.error)
        if (explanation !== undefined) outcome = { ...outcome, error: `${BROWSER_STEP_PREFIX} ${explanation}` }
        // Evidence is kept for every step that ran, pass or fail; a cancelled
        // run's browser is already closed, so there is no page to capture.
        const evidence = cancelSignal?.aborted ? {} : await this.browserEvidence(page, node.nodeId, outcome.passed, recorder, cancelSignal)
        // Windows can also open while the page settles. Closed after a failed
        // step too, so the next step is not blamed for one.
        const late = cancelSignal?.aborted === true ? undefined : await lateWindowFailure(pages)
        // A cancel that landed while the check was pending wins over its outcome.
        const error = outcome.error ?? (cancelSignal?.aborted === true ? undefined : late)
        const notes = [outcome.result.evidenceNote, evidence.evidenceNote].filter(
          (note): note is string => note !== undefined && note !== "",
        )
        return {
          status: error === undefined ? "success" : "error",
          duration: Date.now() - startTime,
          ...(error !== undefined ? { error } : {}),
          browser: { ...outcome.result, ...evidence, ...(notes.length > 0 ? { evidenceNote: notes.join(" ") } : {}) },
        }
      })
    } catch (error) {
      return {
        status: "error",
        duration: Date.now() - startTime,
        error: error instanceof BrowserSessionError ? error.message : `${BROWSER_STEP_PREFIX} the browser stopped unexpectedly`,
        browser: { action: config.action },
      }
    } finally {
      cancelSignal?.removeEventListener("abort", closeOnCancel)
    }
  }

  /**
   * How long evidence waits for the page to settle before it is captured. A
   * passed step has only just acted and the run wants to move on, so it gets
   * the short wait with a tight check, since a stable page costs one check
   * interval on every step of every run; a failed step's evidence is what an agent diagnoses from,
   * and a page that changed just after the failed check is the diagnosis, so
   * it gets the fuller wait `browser_inspect` gives a page a run left open.
   * A failed step has usually waited its own timeout out already, so the
   * fuller cap costs nothing on a page that is stable by then: it bites only
   * when the page is genuinely still moving, which is when it matters — and
   * when the cap runs out anyway, the step's `evidenceNote` says the page was
   * still changing when its evidence was taken.
   */
  private static readonly PASSED_SETTLE_MS = 1_000
  private static readonly PASSED_SETTLE_INTERVAL_MS = 150
  private static readonly FAILED_SETTLE_MS = 3_000

  /**
   * A step's ARIA snapshot and stored screenshot, pass or fail, or a note
   * saying what is missing — including that the page was still moving when
   * its evidence was taken, so a click that starts a slow change does not
   * look like a no-op. Taken of the page as settled, not as the step's
   * action left it, and never able to fail the step it documents.
   */
  private async browserEvidence(
    page: Page,
    nodeId: string,
    passed: boolean,
    recorder: FootageRecorder | null,
    cancelSignal: AbortSignal | undefined,
  ): Promise<Pick<BrowserStepResult, "ariaSnapshot" | "screenshotArtifactId" | "footageArtifactId" | "evidenceNote" | "url" | "title">> {
    // Settle first: a click that signs in navigates a moment later, and a
    // page fills in once its data arrives, so reading at once would store the
    // page before either. Settle never throws and returns no snapshot when
    // the page cannot be read, and capturePage then captures as it always did.
    const settled = passed
      ? await settle(page, WorkflowExecutor.PASSED_SETTLE_MS, WorkflowExecutor.PASSED_SETTLE_INTERVAL_MS)
      : await settle(page, WorkflowExecutor.FAILED_SETTLE_MS)
    // A cancel that landed while the page was settling closed the browser with
    // the step's action already done: capturing a dead page would put "could
    // not be taken" on a step that passed. The step keeps the result it had
    // before evidence, exactly as one cancelled before settling does.
    if (cancelSignal?.aborted) return {}
    // The settled page's url and title are read before the screenshot, which
    // can take seconds: read afterwards they could describe a later page than
    // the snapshot the evidence keeps, and one capture is one moment of one
    // page. Only of a page that could still be read: a browser that died under
    // the step keeps the step's own facts.
    const facts = settled.ariaSnapshot !== undefined ? await pageFacts(page) : {}
    // Before the screenshot, which paints over the page as it is taken.
    const ended = (await recorder?.end(this.hiddenOnPages())) ?? null
    const evidence = await capturePage(
      page,
      this.hiddenOnPages(),
      { screenshot: true, mask: (text) => this.masker(text), ...(settled.ariaSnapshot !== undefined ? { ariaSnapshot: settled.ariaSnapshot } : {}) },
    )
    recorder?.resume(evidence.screenshot)
    const notes: string[] = []
    // Two reads disagreed: the page really was still changing, and what
    // follows is one moment of a moving page, which the reader must not take
    // for the page the step produced. A page that could not be read at all says
    // nothing about movement, so it gets no such note. (A failed step's own
    // timeout usually waited out the change already; this fires most on a
    // passed step's short settle.)
    if (!settled.settled && !settled.unreadable) notes.push("The page was still changing when its evidence was taken.")
    if (evidence.note !== undefined) notes.push(evidence.note)
    let screenshotArtifactId: string | undefined
    if (evidence.screenshot !== undefined && this.deps.saveArtifact !== undefined) {
      try {
        screenshotArtifactId = this.deps.saveArtifact({
          runId: this.activeRunId,
          nodeId,
          kind: "screenshot",
          mime: "image/jpeg",
          body: evidence.screenshot,
        })
      } catch {
        notes.push("The screenshot could not be stored.")
      }
    }
    const footage = typeof ended === "function" ? ended(evidence.screenshot) : ended
    const footageArtifactId = footage === null ? undefined : this.storeFootage(nodeId, footage)
    return {
      ...(footageArtifactId !== undefined ? { footageArtifactId } : {}),
      ...(evidence.ariaSnapshot !== undefined ? { ariaSnapshot: evidence.ariaSnapshot } : {}),
      ...(screenshotArtifactId !== undefined ? { screenshotArtifactId } : {}),
      ...(notes.length > 0 ? { evidenceNote: notes.join(" ") } : {}),
      ...facts,
    }
  }

  /** Without it the video shows the screenshot, so a failure needs no note. */
  private storeFootage(nodeId: string, footage: Uint8Array | "secret_on_page" | "nothing_moved"): string | undefined {
    if (typeof footage === "string") {
      this.deps.onFootageSkipped?.(this.activeRunId, nodeId, footage)
      return undefined
    }
    try {
      const footageArtifactId = this.deps.saveFootage?.(nodeId, Buffer.from(footage.buffer))
      // The run has no room left for it.
      if (footageArtifactId === undefined) this.deps.onFootageSkipped?.(this.activeRunId, nodeId, "limit")
      return footageArtifactId
    } catch {
      return undefined
    }
  }

  /** What no picture of a page may show. */
  private hiddenOnPages(): readonly string[] {
    return [...this.maskedValues(), ...(this.deps.hiddenOnPages ?? [])]
  }

  /** Whether `node` acts on the run's page: a browser step, or a call into a workflow that has one. */
  private drivesBrowser(node: WorkflowNode): boolean {
    if (node.type === "browser") return true
    const targetId = node.type === "workflow" ? node.config?.["targetWorkflowId"] : undefined
    return typeof targetId === "string" && this.workflowReachesBrowser(targetId)
  }

  /**
   * Whether `workflowId`, or any workflow it calls, has a `browser` node.
   *
   * Visited workflows are tracked by *id*, not by the object `resolveWorkflow`
   * returns: a resolver may hand back a fresh snapshot per call, and a call
   * cycle (which a target edited after the caller was saved can introduce)
   * would then be walked for ever.
   */
  private workflowReachesBrowser(workflowId: string): boolean {
    const seen = new Set<string>()
    const pending = [workflowId]
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue
      seen.add(id)
      const workflow = this.deps.resolveWorkflow?.(id)
      if (workflow === undefined) continue
      for (const node of workflow.nodes) {
        if (node.type === "browser") return true
        const calledId = node.type === "workflow" ? node.config?.["targetWorkflowId"] : undefined
        if (typeof calledId === "string") pending.push(calledId)
      }
    }
    return false
  }

  // -------------------- HTTP request --------------------

  private async executeHttpRequest(
    node: WorkflowNode,
    cancelSignal?: AbortSignal,
    /** Set on the second try of an OAuth request: what the first one sent. */
    refused?: { readonly sent: OutgoingRequest | undefined },
  ): Promise<NodeResult> {
    const forceRefreshToken = refused !== undefined
    const config = node.config ?? {}
    const bodyType = config["bodyType"] as string | undefined
    // JSON-RPC over HTTP is always a POST, whatever method the node was left on.
    let method = bodyType === "jsonrpc" ? "POST" : ((config["method"] as string | undefined) ?? "GET")
    let url = (config["url"] as string | undefined) ?? ""
    type KVField = ReadonlyArray<{ readonly key: string; readonly value: string; readonly active?: boolean }> | undefined
    const headersField = config["headers"] as KVField
    const body = config["body"] as string | Record<string, unknown> | undefined
    const timeout = (config["timeout"] as number | undefined) ?? 30
    const auth = config["auth"] as HttpAuthConfig | undefined
    // A signature covers one URL: a redirect would carry it somewhere it does not fit.
    const signed = auth?.type === "awsSigV4" || auth?.type === "digest"
    const followRedirects = !signed && ((config["followRedirects"] as boolean | undefined) ?? true)
    const sslVerify = (config["sslVerify"] as boolean | undefined) ?? true
    const useCookieJar = (config["useCookieJar"] as boolean | undefined) ?? true
    const formDataEntries = config["formDataEntries"] as readonly FormDataEntryLike[] | undefined
    const urlEncodedEntries = config["urlEncodedEntries"] as KVField
    const fileUploads = config["fileUploads"] as readonly FileUploadLike[] | undefined
    const extractors = config["extractors"] as Record<string, string> | undefined
    const expectedStatus = config["expectedStatus"] as number | readonly number[] | undefined
    const allowRpcError = (config["allowRpcError"] as boolean | undefined) ?? false
    // What authentication adds is kept apart, so that run history can hide it whatever its value is.
    const authHeaders: Record<string, string> = {}
    const authQuery: Record<string, string> = {}
    const withExtractorOutcomes = (result: NodeResult): NodeResult => {
      const hidden = Object.keys(authQuery)
      const named = hidden.length > 0 ? { ...result, [AUTH_QUERY]: hidden } : result
      return extractors ? { ...named, extractorOutcomes: this.extractVariables(node.nodeId, extractors, named) } : named
    }

    if (!url) {
      throw new Error("URL is required for HTTP request")
    }

    url = this.substituteVariables(url, { allowSecrets: false })

    if (this.deps.baseUrl && !url.startsWith("http")) {
      url = `${this.deps.baseUrl}${url}`
    }

    const pathVariables = this.normalizeKeyValueField(config["pathVariables"] as KVField)
    for (const [key, value] of Object.entries(pathVariables)) {
      url = url.split(`{${key}}`).join(encodeURIComponent(value))
    }

    let headers = this.normalizeKeyValueField(headersField)
    const queryParams = this.normalizeKeyValueField(config["queryParams"] as KVField)
    addCookieRows(headers, this.normalizeKeyValueField(config["cookies"] as KVField))

    let digest: { readonly username: string; readonly password: string } | undefined
    const withheld = new WithheldLog()
    let originBound: OriginBound
    try {
      originBound = await this.applyAuthForOrigin(auth, { headers, queryParams, authHeaders, authQuery }, {
        signal: cancelSignal, timeoutMs: timeout * 1000, sslVerify, forceRefresh: forceRefreshToken,
      }, withheld)
      digest = this.digestLogin(auth)
    } catch (authError) {
      if (!(authError instanceof AuthError)) throw authError
      return withExtractorOutcomes({ status: "error", error: authError.message, method, url, duration: 0 })
    }

    let fetchBody: string | Buffer | UndiciFormData | undefined
    try {
      fetchBody = bodyType === "graphql"
        ? this.buildGraphqlRequest(config["graphql"] as GraphqlBody | undefined, method, headers, queryParams)
        : bodyType === "jsonrpc"
          ? this.buildJsonrpcRequest(config["jsonrpc"] as JsonrpcBody | undefined, headers)
          : bodyType === "soap"
            ? this.buildSoapRequest(config["soap"] as SoapBody | undefined, headers)
            : await this.buildHttpRequestBody(bodyType, body, headers, formDataEntries, urlEncodedEntries, fileUploads)
    } catch (bodyError) {
      return withExtractorOutcomes({ status: "error", error: `Failed to build request body: ${String(bodyError)}`, method, url: appendQueryParams(url, queryParams), duration: 0 })
    }

    url = appendQueryParams(url, queryParams)

    // The pre-request script sees the request exactly as it would be sent —
    // placeholders resolved, auth applied — so it can sign it, and may change
    // any of it. Whatever it leaves still goes through SafeHttp's URL checks.
    const scripts = config["scripts"] as HttpScriptsConfig | undefined
    let preRequest: ScriptOutcome | undefined
    if (scripts?.preRequest?.trim()) {
      const textBody = typeof fetchBody === "string" ? fetchBody : null
      const run = await this.runNodeScript("preRequest", scripts.preRequest, scripts, {
        request: { method, url, headers: { ...headers }, body: textBody },
      }, cancelSignal)
      preRequest = run.outcome
      if (!run.request) {
        return withExtractorOutcomes({ status: "error", error: scriptFailure(run.outcome) ?? "Pre-request script failed", method, url, duration: 0, scripts: [run.outcome] })
      }
      method = run.request.method
      url = run.request.url
      headers = run.request.headers
      if (run.request.body !== textBody) fetchBody = run.request.body ?? undefined
    }
    const withScripts = (result: NodeResult): NodeResult =>
      withExtractorOutcomes(preRequest ? { ...result, scripts: [preRequest] } : result)
    const form = fetchBody instanceof UndiciFormData ? fetchBody : undefined

    // Signed last, over exactly what is sent — after the script, on every attempt.
    if (auth?.type === "awsSigV4") {
      try {
        ({ url, headers, body: fetchBody } = await this.signAwsRequest(auth.awsSigV4, method, url, headers, fetchBody))
      } catch (authError) {
        if (!(authError instanceof AuthError)) throw authError
        return withScripts({ status: "error", error: authError.message, method, url, duration: 0 })
      }
    }

    // A placeholder `substituteVariables` could not resolve is left in the
    // request verbatim, so the assembled end state tells us what went out
    // unresolved. Reported per node so a `{{env.*}}`/`{{variables.*}}` that
    // stayed literal — commonly a 401 from the target that reads as bad
    // credentials — surfaces on the run result instead of looking like a
    // service error.
    const unresolvedPlaceholders = collectUnresolvedPlaceholders([
      url,
      ...Object.values(headers),
      ...Object.values(queryParams),
      ...(typeof fetchBody === "string" ? [fetchBody] : []),
    ])

    const sentCookies = new SentCookieLog()
    // The last hop of the last request: a redirect or a Digest answer replaces it.
    let outgoing: OutgoingRequest | undefined
    const record = (request: OutgoingRequest | undefined): Pick<NodeResult, typeof SENT> => request === undefined ? {} : {
      [SENT]: sentRequest(request, { url, method, form, authHeaders, authQuery, secrets: this.maskedValues() }),
    }
    const startTime = Date.now()

    try {
      this.deps.http.validateUrl(url)

      // The node's timeout is the only deadline: SafeHttp composes it with the
      // cancel signal, and its own default applies to callers that set none.
      const fetchInit: UndiciRequestInit = {
        method,
        headers,
        ...(cancelSignal ? { signal: cancelSignal } : {}),
      }
      if (fetchBody !== undefined && method !== "GET") {
        fetchInit.body = fetchBody
      }

      const files = filesSentBy([node])
      const fetchOptions = {
        followRedirects,
        ...(files.length > 0 ? { beforeBody: async (origin: string) => this.deps.beforeSendingFiles?.(files, origin) } : {}),
        rejectUnauthorized: sslVerify,
        timeoutMs: timeout * 1000,
        onCookiesSent: sentCookies.record,
        ...(this.deps.recordRequests === false ? {} : { onSend: (request: OutgoingRequest) => { outgoing = request } }),
        originBound,
        ...(useCookieJar ? { cookieJar: this.cookieJar } : {}),
      }
      let response = await this.deps.http.safeFetch(url, fetchInit, fetchOptions)
      // Digest: the server's 401 carries the challenge; answer it once.
      const challenge = digest && response.status === 401 ? parseDigestChallenge(response.headers.get("www-authenticate") ?? "") : null
      if (digest && challenge) {
        await response.body?.cancel()
        const target = new URL(url)
        const authorization = digestAuthorization(challenge, { ...digest, method, uri: `${target.pathname}${target.search}` })
        const answered = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "authorization"))
        response = await this.deps.http.safeFetch(url, { ...fetchInit, headers: { ...answered, Authorization: authorization } }, fetchOptions)
      }
      // An OAuth token the API no longer accepts (revoked, rotated, or expired
      // early): fetch a fresh one and send the request once more.
      if (response.status === 401 && auth?.type === "oauth2" && !forceRefreshToken) {
        await response.body?.cancel()
        const again = await this.executeHttpRequest(node, cancelSignal, { sent: outgoing })
        // Without a new token nothing more went out: the request the API refused is the one to show.
        return again[SENT] === undefined ? { ...again, ...record(outgoing) } : again
      }
      const { bytes, truncated } = await this.deps.http.readBodyCapped(response, MAX_RESPONSE_BODY_BYTES)
      const statusCode = response.status
      const duration = Date.now() - startTime
      const decoded = decodeBody(bytes, response.headers.get("content-type") ?? "", truncated)
      // Later steps read this body too, so it cannot be masked here: a cut one loses the part of a secret at its end instead.
      const kept = (text: string): string => (truncated ? withoutCutSecret(text, this.maskedValues()) : text)
      const responseText = decoded === null ? null : kept(decoded)
      // fetch decodes gzip/br/deflate, but Content-Length counts the encoded
      // bytes, so it is only the body's size when nothing was decoded.
      const encoding = response.headers.get("content-encoding")
      const declaredSize = !encoding || encoding === "identity" ? Number(response.headers.get("content-length") ?? "") : Number.NaN
      const responseSizeBytes = !truncated ? bytes.byteLength : Number.isFinite(declaredSize) && declaredSize > 0 ? declaredSize : undefined

      let responseBody: unknown
      if (responseText === null) {
        // A cut mid-triple would base64-encode part of the next byte, leaving a character prefix of a secret at the edge.
        const complete = truncated ? bytes.subarray(0, bytes.length - (bytes.length % 3)) : bytes
        responseBody = kept(complete.toString("base64"))
      } else if (truncated) {
        responseBody = responseText
      } else {
        try {
          responseBody = JSON.parse(responseText)
        } catch {
          responseBody = responseText
        }
      }

      let status: string
      if (statusCode >= 200 && statusCode < 300) status = "success"
      else if (statusCode >= 300 && statusCode < 400) status = "redirect"
      else if (statusCode >= 400 && statusCode < 500) status = "client_error"
      else if (statusCode >= 500) status = "server_error"
      else status = "unknown"

      // expectedStatus fully replaces the default 2xx-passes rule when set: a
      // matched non-2xx (e.g. an intentional 409) passes, and an unmatched 2xx
      // (the guard regressed) fails — polarity a status-range check alone can't express.
      if (expectedStatus !== undefined) {
        const expectedList = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus]
        status = expectedList.includes(statusCode) ? "success" : "error"
      }

      // A JSON-RPC server answers 200 with an `error` member when the call
      // failed, exactly like a GraphQL `errors` array. Unlike GraphQL, the
      // node fails on it by default; `allowRpcError` opts out so an assertion
      // can check `response.body.error`.
      const rpcErrorFailure = bodyType === "jsonrpc" && !allowRpcError ? jsonRpcErrorFailure(responseBody) : undefined
      if (rpcErrorFailure !== undefined) {
        status = "error"
      }

      // A SOAP Fault is the message's own failure report on an HTTP 200. It
      // fails the node unless the expected status says this outcome was wanted.
      const soapFault = bodyType === "soap" && typeof responseBody === "string" ? findSoapFault(responseBody) : undefined
      if (soapFault !== undefined && expectedStatus === undefined) {
        status = "error"
      }

      const responseHeaders = toHeaderRecord(response.headers)

      const result: NodeResult = {
        status,
        statusCode,
        ...(expectedStatus !== undefined ? { expectedStatus } : {}),
        ...(rpcErrorFailure !== undefined ? { error: rpcErrorFailure } : {}),
        ...(soapFault !== undefined && status === "error" ? { error: soapFaultText(soapFault) } : {}),
        headers: responseHeaders,
        body: responseBody,
        duration,
        method,
        url,
        response: {
          body: responseBody,
          headers: responseHeaders,
          statusCode,
          ...(truncated ? { truncated: true } : {}),
          ...(responseText === null ? { bodyEncoding: "base64" as const } : {}),
          ...(responseSizeBytes !== undefined ? { responseSizeBytes } : {}),
          ...(soapFault === undefined ? {} : { fault: soapFault }),
        },
        ...(unresolvedPlaceholders.length > 0 ? { unresolvedPlaceholders } : {}),
        ...sentCookies.field(),
        ...record(outgoing),
        ...withheld.field(),
      }

      return withScripts(result)
    } catch (error) {
      if (error instanceof SafeUrlError || error instanceof AuthError) {
        return withScripts({
          status: "error",
          error: error.message,
          method,
          url,
          duration: 0,
          ...(expectedStatus !== undefined ? { expectedStatus } : {}),
          ...(unresolvedPlaceholders.length > 0 ? { unresolvedPlaceholders } : {}),
          ...sentCookies.field(),
          ...record(outgoing),
          ...withheld.field(),
        })
      }
      return withScripts({
        status: "error",
        ...sentCookies.field(),
        ...record(outgoing),
        ...withheld.field(),
        // Sent but unanswered (refused, reset, timed out): a retry may get through.
        networkError: true,
        error: cancelSignal?.aborted
          ? "Request cancelled"
          : error instanceof Error && error.name === "TimeoutError"
            ? `Request timed out after ${timeout}s`
            : (describeNetworkError(error, url) ?? String(error)),
        method,
        url,
        duration: Date.now() - startTime,
        ...(expectedStatus !== undefined ? { expectedStatus } : {}),
        ...(unresolvedPlaceholders.length > 0 ? { unresolvedPlaceholders } : {}),
      })
    }
  }

  /**
   * The node's request (retried per `config.retry`), then its post-response
   * script, once, on the response the node ends with. A request that got no
   * response has nothing for the script to read, so the script does not run.
   * Finally the contract check: with `contract` on, the response body must
   * match the `responseSchemas` entry for its status (exact, then class, then
   * default), and a status the schemas do not declare is itself a violation.
   * Last, with `extractorMiss: "fail"`, a request that otherwise passed fails
   * when an extractor found no value.
   */
  private async executeHttpRequestNode(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const scripted = await this.executeHttpRequestWithScript(node, cancelSignal)
    const result = await this.applyContractCheck(node, scripted, cancelSignal)
    // An unfollowed redirect passes too. A cancelled run records a step failed here as cancelled.
    if (node.config?.["extractorMiss"] !== "fail" || (result.status !== "success" && result.status !== "redirect")) return result
    const error = extractorMissError(result.extractorOutcomes)
    return error === undefined ? result : { ...result, status: "error", error }
  }

  private async applyContractCheck(node: WorkflowNode, result: NodeResult, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const contract = effectiveContract(node.config, this.deps.contract)
    if (contract === "off") return result
    const schemas = node.config?.["responseSchemas"] as Readonly<Record<string, unknown>> | undefined
    if (schemas === undefined) return result
    if (result.statusCode === undefined || cancelSignal?.aborted) return result

    const key = responseSchemaKey(schemas, result.statusCode)
    let evaluation: AssertionEvaluation
    if (key === undefined) {
      evaluation = this.undeclaredStatusEvaluation(node.nodeId, result, schemas)
    } else {
      const rule = { source: "prev", path: "response.body", operator: "matchesSchema", expectedValue: schemas[key] } as const
      await this.prepareRules([rule])
      evaluation = this.evaluateAssertion(0, rule, () => ({ state: "resolved", nodeId: node.nodeId, result }), node.nodeId)
    }

    const checked: NodeResult = { ...result, assertionEvaluations: [evaluation] }
    // "warn" records and shows the violation without failing the node.
    if (evaluation.outcome === "pass" || contract === "warn") return checked
    // A request that already failed keeps its own reason; the violations are in `assertions`.
    const error =
      key === undefined
        ? `Response status ${result.statusCode} is not declared by the contract (declared: ${Object.keys(schemas).join(", ")})`
        : `Response does not match the schema for status ${key}`
    return { ...checked, status: "error", error: result.error ?? error }
  }

  /** The violation for a status `responseSchemas` never declared: a single SchemaViolation at the root. */
  private undeclaredStatusEvaluation(
    nodeId: string,
    result: NodeResult,
    schemas: Readonly<Record<string, unknown>>,
  ): AssertionEvaluation {
    const declared = Object.keys(schemas).sort().join(", ")
    return {
      ruleIndex: 0,
      source: "prev",
      path: "",
      operator: "matchesSchema",
      sourceNodeId: nodeId,
      expectedState: "literal",
      expectedType: null,
      actualState: "present",
      actualType: jsonValueType(result.body),
      outcome: "fail",
      reasonCode: "comparison-failed",
      detail: `status ${result.statusCode} is not declared`,
      schemaErrors: [{ path: "", message: `Status ${result.statusCode} is not declared by the contract (declared: ${declared})` }],
    }
  }

  private async executeHttpRequestWithScript(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const result = await this.executeHttpRequestWithRetry(node, cancelSignal)
    const scripts = node.config?.["scripts"] as HttpScriptsConfig | undefined
    if (!scripts?.postResponse?.trim() || result.statusCode === undefined || cancelSignal?.aborted) return result
    const response: ScriptResponse = {
      status: result.statusCode,
      headers: result.headers ?? {},
      body: result.body,
      responseTime: result.duration ?? 0,
    }
    const run = await this.runNodeScript("postResponse", scripts.postResponse, scripts, { response }, cancelSignal)
    const outcomes = [...(result.scripts ?? []), run.outcome]
    const failure = scriptFailure(run.outcome)
    if (failure === undefined) return { ...result, scripts: outcomes }
    // A request that already failed keeps its own reason; the script's is in `scripts`.
    return { ...result, status: "error", error: result.error ?? failure, scripts: outcomes }
  }

  /** Runs one of a node's scripts against this run's variables, environment, data row and the secrets it names. */
  private runNodeScript(
    phase: ScriptOutcome["phase"],
    source: string,
    scripts: HttpScriptsConfig,
    subject: { readonly request: ScriptRequest } | { readonly response: ScriptResponse },
    cancelSignal: AbortSignal | undefined,
  ): Promise<ScriptRunResult> {
    const secrets: Record<string, string> = {}
    for (const name of scriptSecretNames(source)) {
      const value = this.deps.secrets?.[name]
      if (value !== undefined) secrets[name] = value
    }
    return runScript({
      phase,
      source,
      timeoutMs: scripts.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
      variables: this.workflowVariables,
      env: this.environmentVariables,
      data: this.deps.data ?? {},
      secrets,
      maskedValues: this.maskedValues(),
      ...subject,
      uuid: () => this.deps.functions.uuid(),
    }, cancelSignal)
  }

  /**
   * The node's request, sent again per `config.retry` — the structured way to
   * poll, since a workflow has no loops. Each attempt is a full request
   * (placeholders and extractors re-run), and the node's result is the last
   * attempt's plus the list of every attempt. A request that could not be sent
   * at all (a blocked URL, a body that would not build) is not retried.
   */
  private async executeHttpRequestWithRetry(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const retry = node.config?.["retry"] as HttpRetryConfig | undefined
    if (!retry) return this.executeHttpRequest(node, cancelSignal)
    const until = retry.until ?? []
    await this.prepareRules(until)
    const attempts: HttpAttempt[] = []
    for (;;) {
      const attempt = await this.executeHttpRequest(node, cancelSignal)
      attempts.push(toHttpAttempt(attempt))
      const result: NodeResult = { ...attempt, attempts }
      if (cancelSignal?.aborted) return { ...result, status: "cancelled" }
      if (this.retryDone(node.nodeId, attempt, until)) return result

      if (attempts.length >= retry.maxAttempts) {
        // The scheduler keeps this verdict and classes the cause like any other error.
        return { ...result, status: "error", error: retryExhaustedError(attempt, attempts.length, until.length > 0) }
      }
      // Harness mode collapses waits, as it does for Delay.
      const waitMs = this.deps.baseUrl ? 0 : retryDelayMs(retry, attempts.length)
      if (!(await waitFor(waitMs, cancelSignal))) return { ...result, status: "cancelled" }
    }
  }

  /** Whether `attempt` ends the retries: it was never sent, or it meets `until` (with no condition, any response below 500). */
  private retryDone(nodeId: string, attempt: NodeResult, until: NonNullable<HttpRetryConfig["until"]>): boolean {
    const sent = attempt.statusCode !== undefined || attempt["networkError"] === true
    if (!sent) return true
    if (until.length === 0) return attempt["networkError"] !== true && (attempt.statusCode ?? 0) < 500
    return until.every((rule, index) =>
      this.evaluateAssertion(index, rule, () => ({ state: "resolved", nodeId, result: attempt }), nodeId).outcome === "pass")
  }

  // -------------------- gRPC --------------------

  /**
   * A unary gRPC call. Any status but the expected one (OK unless
   * `expectedStatus` names another) fails the node; the result carries the
   * decoded message, the status, and the initial and trailing metadata.
   */
  // fallow-ignore-next-line complexity -- one call lifecycle: build the request, resolve the schema, call, classify the status; the failure returns share one result shape.
  private async executeGrpc(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const prepared = await this.prepareGrpcCall(node, cancelSignal)
    if ("failure" in prepared) return prepared.failure
    const { call, extractors, expectedStatus } = prepared
    const failed = (error: string, extra: Partial<NodeResult> = {}): NodeResult =>
      this.grpcResult(node.nodeId, extractors, { status: "error", error, target: call.target, rpc: call.rpc, duration: 0, ...extra })
    if (node.config?.["callType"] === "server-streaming") {
      return failed("A server-streaming call runs through the stream lifecycle, not this path")
    }
    const startTime = Date.now()
    try {
      this.deps.http.assertHostAllowed(call.target)
      const schema = await loadGrpcSchema(call.connection, call.source)
      const response = await callUnary({
        connection: call.connection,
        schema,
        service: call.service,
        method: call.method,
        message: call.message,
        metadata: call.metadata,
        deadlineMs: call.deadlineMs,
        signal: cancelSignal,
      })
      const duration = Date.now() - startTime
      const ok = expectedStatus === undefined ? response.code === 0 : response.codeName === expectedStatus
      const shaped = {
        body: response.body,
        status: response.codeName,
        statusCode: response.code,
        statusMessage: response.statusMessage,
        headers: response.headers,
        trailers: response.trailers,
      }
      const base = { target: call.target, rpc: call.rpc, duration, statusCode: response.code, headers: response.headers, body: response.body, response: shaped }
      if (ok) return this.grpcResult(node.nodeId, extractors, this.grpcUnresolved(call, { status: "success", ...base }))
      const expectation = expectedStatus === undefined ? "" : ` (expected ${expectedStatus})`
      const reason = response.statusMessage === "" ? "" : `: ${response.statusMessage}`
      return this.grpcResult(node.nodeId, extractors, this.grpcUnresolved(call, { status: "error", ...base, error: `gRPC ${call.rpc} returned ${response.codeName}${expectation}${reason}` }))
    } catch (error) {
      const text = error instanceof SafeUrlError || error instanceof GrpcSchemaError ? error.message : String(error)
      return failed(cancelSignal?.aborted ? "Call cancelled" : text, { duration: Date.now() - startTime })
    }
  }

  /** A node result with the node's extractors applied, so a gRPC node captures variables like an HTTP one. */
  private grpcResult(nodeId: string, extractors: Record<string, string> | undefined, result: NodeResult): NodeResult {
    return extractors ? { ...result, extractorOutcomes: this.extractVariables(nodeId, extractors, result) } : result
  }

  private grpcUnresolved(call: GrpcCall, result: NodeResult): NodeResult {
    return call.unresolvedPlaceholders.length > 0 ? { ...result, unresolvedPlaceholders: call.unresolvedPlaceholders } : result
  }

  /**
   * Everything a gRPC node needs before it connects: the substituted target and
   * message, metadata with auth applied, the schema source and the TLS
   * connection. Shared by the unary call and the server-streaming adapter, so
   * both read the node's config the same way.
   */
  private async prepareGrpcCall(
    node: WorkflowNode,
    cancelSignal: AbortSignal | undefined,
  ): Promise<{ readonly call: GrpcCall; readonly extractors: Record<string, string> | undefined; readonly expectedStatus: string | undefined } | { readonly failure: NodeResult }> {
    const config = node.config ?? {}
    const extractors = config["extractors"] as Record<string, string> | undefined
    const service = (config["service"] as string | undefined) ?? ""
    const method = (config["method"] as string | undefined) ?? ""
    const expectedStatus = config["expectedStatus"] as string | undefined
    const sslVerify = (config["sslVerify"] as boolean | undefined) ?? true
    const deadline = (config["deadline"] as number | undefined) ?? 30
    const target = this.substituteVariables((config["target"] as string | undefined) ?? "", { allowSecrets: false }).trim()
    const rpc = `${service}/${method}`
    const failed = (error: string, extra: Partial<NodeResult> = {}): { failure: NodeResult } => ({
      failure: this.grpcResult(node.nodeId, extractors, { status: "error", error, target, rpc, duration: 0, ...extra }),
    })
    if (target === "") return failed("Target is required for a gRPC call")
    if (service === "" || method === "") return failed("Service and method are required for a gRPC call")

    let message: unknown
    try {
      message = JSON.parse(this.substituteVariables((config["message"] as string | undefined) ?? "{}", { json: true }))
    } catch {
      return failed("The message is not valid JSON")
    }
    if (typeof message !== "object" || message === null || Array.isArray(message)) return failed("The message must be a JSON object")

    const headers = this.normalizeKeyValueField(config["metadata"] as Array<{ key: string; value: string; active?: boolean }> | undefined)
    const query: Record<string, string> = {}
    const auth = config["auth"] as HttpAuthConfig | undefined
    try {
      if (auth?.type === "awsSigV4" || auth?.type === "digest") throw new AuthError(`${auth.type === "digest" ? "Digest" : "AWS Signature V4"} auth is not supported on gRPC nodes`)
      await this.applyAuthConfig(auth, headers, query, { signal: cancelSignal, timeoutMs: deadline * 1000, sslVerify, forceRefresh: false })
      if (Object.keys(query).length > 0) throw new AuthError("An API key cannot be added to the query of a gRPC call: send it in metadata")
    } catch (authError) {
      if (!(authError instanceof AuthError)) throw authError
      return failed(authError.message)
    }
    const metadata = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
    const unresolvedPlaceholders = collectUnresolvedPlaceholders([target, JSON.stringify(message), ...Object.values(metadata)])
    const source: GrpcSchemaSource = config["schemaSource"] === "proto"
      ? { kind: "proto", files: (config["protoFiles"] as Record<string, string> | undefined) ?? {} }
      : { kind: "reflection" }
    const connection: GrpcConnection = {
      target,
      tls: (config["tls"] as boolean | undefined) ?? false,
      sslVerify,
      tlsOptionsFor: (url, verify) => this.deps.http.tlsOptionsFor(url, verify),
      proxyFor: (hostPort) => this.deps.http.proxyFor(hostPort),
    }
    return {
      call: { connection, source, service, method, message, metadata, deadlineMs: deadline * 1000, target, rpc, unresolvedPlaceholders },
      extractors,
      expectedStatus,
    }
  }

  // -------------------- Server-Sent Events --------------------
  // -------------------- Stream listeners (SSE, WebSocket) --------------------

  /**
   * One stream node's two-phase lifecycle, protocol-neutral. The protocol's
   * adapter opens the stream; the node's Ready path continues once it has, and
   * a background consumer collects messages until the limit, a finish rule, the
   * timeout or the end of the stream, then records the result and traverses the
   * Complete path. Returns false when the handshake failed (the node's failed
   * result is already recorded and nothing further runs).
   */
  // fallow-ignore-next-line complexity -- this is one listener lifecycle: prepare the request, open the stream, then register its owned task; splitting those transitions obscures the cancellation boundary between them.
  private async startStreamListener(
    node: WorkflowNode,
    nodes: Map<string, WorkflowNode>,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<boolean> {
    const startedAt = this.deps.clock.isoNow()
    const secretRefs = collectSecretRefs(node.config)
    const startTime = Date.now()
    const abortController = new AbortController()
    const signal = cancelSignal ? AbortSignal.any([abortController.signal, cancelSignal]) : abortController.signal

    this.updateNodeStatus(node.nodeId, "running")
    let prepared: PreparedStream
    try {
      prepared = node.type === "websocket"
        ? await this.prepareWebsocketStream(node, signal)
        : node.type === "grpc"
          ? await this.prepareGrpcStream(node, signal)
          : await this.prepareSseStream(node, signal)
    } catch (error) {
      if (error instanceof StreamHandshakeError) {
        this.completeStreamNode(node, { status: "error", error: error.message, ...error.details, duration: 0 }, startedAt, secretRefs)
        return false
      }
      if (error instanceof SafeUrlError) {
        this.completeStreamNode(node, { status: "error", error: error.message, duration: 0 }, startedAt, secretRefs)
        return false
      }
      throw error
    }

    const { adapter, request, unresolvedPlaceholders } = prepared
    const unresolved = unresolvedPlaceholders.length > 0 ? { unresolvedPlaceholders } : {}
    try {
      await adapter.open()
    } catch (error) {
      await adapter.close().catch(() => undefined)
      const base: NodeResult = { status: "error", ...request, duration: Date.now() - startTime, ...unresolved, ...prepared.withheld?.field() }
      this.completeStreamNode(node, error instanceof StreamHandshakeError
        ? { ...base, ...error.details, error: error.message }
        : { ...base, error: streamErrorText(error, request.url) }, startedAt, secretRefs)
      return false
    }

    this.streamListeners.set(node.nodeId, abortController)
    let task: Promise<void>
    task = this.consumeStreamListener({ node, nodes, edges, cancelSignal, prepared, startedAt, secretRefs, startTime }).finally(() => {
      this.streamListeners.delete(node.nodeId)
      this.streamTasks.delete(task)
    })
    this.streamTasks.add(task)
    return true
  }

  // fallow-ignore-next-line complexity -- success, an incomplete stream, and cancellation errors are the terminal states of the same listener task; extracting them would split its result ownership.
  private async consumeStreamListener(input: {
    readonly node: WorkflowNode
    readonly nodes: Map<string, WorkflowNode>
    readonly edges: readonly WorkflowEdge[]
    readonly cancelSignal: AbortSignal | undefined
    readonly prepared: PreparedStream
    readonly startedAt: string
    readonly secretRefs: readonly string[]
    readonly startTime: number
  }): Promise<void> {
    const { node, prepared, startedAt, secretRefs, startTime } = input
    const { adapter, request, maxMessages, finishConditions, extractors, unresolvedPlaceholders } = prepared
    const unresolved = { ...(unresolvedPlaceholders.length > 0 ? { unresolvedPlaceholders } : {}), ...prepared.withheld?.field() }
    try {
      await this.prepareRules(finishConditions)
      const collected = await collectStreamMessages(adapter, {
        maxMessages,
        ...(finishConditions.length === 0 ? {} : { finishWhen: (message: StreamMessage) => this.streamMessageMatches(message, finishConditions) }),
      })
      const duration = Date.now() - startTime
      const body = adapter.resultBody(collected)
      const handshake = adapter.handshake
      const base = { ...handshake, body, duration, ...request, response: { ...handshake, body, duration }, ...unresolved }
      const incomplete = collected.termination === "stream-ended" && adapter.endsCleanly !== true
      // The node's own status goes last: a protocol status name in the
      // handshake (gRPC's "OK") is result detail, not the node's outcome.
      const result: NodeResult = incomplete
        ? {
            ...base, status: "error",
            error: `${adapter.label} stream ended after ${collected.messageCount}/${maxMessages} captured matching ${adapter.unit}(s)`,
          }
        : { ...base, status: "success" }
      const completed = this.completeStreamNode(node, result, startedAt, secretRefs, extractors)
      if (completed.status === "success") {
        await this.traverseStreamCompleteEdges(node, input.nodes, input.edges, input.cancelSignal)
      }
    } catch (error) {
      await adapter.close().catch(() => undefined)
      this.completeStreamNode(node, {
        status: "error",
        error: streamErrorText(error, request.url),
        ...request,
        duration: Date.now() - startTime,
        ...unresolved,
      }, startedAt, secretRefs, extractors)
    }
  }

  /** The request an SSE node sends: GET with `Accept: text/event-stream`, auth and cookies applied. */
  private async prepareSseStream(node: WorkflowNode, signal: AbortSignal): Promise<PreparedStream> {
    const config = node.config ?? {}
    const timeout = (config["timeout"] as number | undefined) ?? 30
    const followRedirects = (config["followRedirects"] as boolean | undefined) ?? true
    const sslVerify = (config["sslVerify"] as boolean | undefined) ?? true
    const auth = config["auth"] as HttpAuthConfig | undefined
    let url = (config["url"] as string | undefined) ?? ""
    if (!url) throw new StreamHandshakeError("URL is required for SSE stream")

    url = this.substituteVariables(url, { allowSecrets: false })
    if (this.deps.baseUrl && !url.startsWith("http")) url = `${this.deps.baseUrl}${url}`
    let headers = this.normalizeKeyValueField(config["headers"] as KeyValueRows)
    const queryParams = this.normalizeKeyValueField(config["queryParams"] as KeyValueRows)
    const authQuery: Record<string, string> = {}
    const withheld = new WithheldLog()
    let originBound: OriginBound
    try {
      originBound = await this.applyAuthForOrigin(auth, { headers, queryParams, authHeaders: {}, authQuery }, {
        // A zero SSE timeout means "no deadline" for the stream, not for the token request.
        signal, timeoutMs: timeout * 1000 || 30_000, sslVerify, forceRefresh: false,
      }, withheld)
      if (auth?.type === "digest") throw new AuthError("Digest auth: not supported on SSE stream nodes")
      for (const key of Object.keys(headers)) if (key.toLowerCase() === "accept") delete headers[key]
      headers["Accept"] = "text/event-stream"
      url = appendQueryParams(url, queryParams)
      if (auth?.type === "awsSigV4") {
        ({ url, headers } = await this.signAwsRequest(auth.awsSigV4, "GET", url, headers, undefined))
      }
    } catch (authError) {
      if (!(authError instanceof AuthError)) throw authError
      throw new StreamHandshakeError(authError.message, { method: "GET", url, [AUTH_QUERY]: Object.keys(authQuery) })
    }
    const eventType = config["eventType"] as string | undefined
    return {
      adapter: new SseAdapter({
        http: this.deps.http, url, headers, signal, sslVerify, timeoutMs: timeout * 1000, originBound,
        followRedirects: followRedirects && auth?.type !== "awsSigV4",
        cookieJar: this.cookieJar,
        maskedValues: this.maskedValues(),
        ...(eventType === undefined ? {} : { eventType }),
      }),
      request: { method: "GET", url, [AUTH_QUERY]: Object.keys(authQuery) },
      withheld,
      maxMessages: (config["maxEvents"] as number | undefined) ?? 1,
      finishConditions: (config["finishConditions"] as readonly StreamFinishCondition[] | undefined) ?? [],
      extractors: config["extractors"] as Record<string, string> | undefined,
      unresolvedPlaceholders: collectUnresolvedPlaceholders([url, ...Object.values(headers), ...Object.values(queryParams)]),
    }
  }

  /**
   * The connection a WebSocket node opens. Auth becomes handshake headers (or a
   * query parameter for an API key); the dispatcher carries the network
   * settings, looked up under the http(s) form of the URL so host-scoped client
   * certificates match.
   */
  private async prepareWebsocketStream(node: WorkflowNode, signal: AbortSignal): Promise<PreparedStream> {
    const config = node.config ?? {}
    const timeout = (config["timeout"] as number | undefined) ?? 30
    const sslVerify = (config["sslVerify"] as boolean | undefined) ?? true
    const auth = config["auth"] as HttpAuthConfig | undefined
    let url = (config["url"] as string | undefined) ?? ""
    if (!url) throw new StreamHandshakeError("URL is required for WebSocket stream")

    url = this.substituteVariables(url, { allowSecrets: false })
    const headers = this.normalizeKeyValueField(config["headers"] as KeyValueRows)
    const queryParams = this.normalizeKeyValueField(config["queryParams"] as KeyValueRows)
    const authQuery: Record<string, string> = {}
    try {
      await this.applyAuthConfig(auth, headers, authQuery, {
        signal, timeoutMs: timeout * 1000 || 30_000, sslVerify, forceRefresh: false,
      })
      if (auth?.type === "digest" || auth?.type === "awsSigV4") {
        throw new AuthError(`${auth.type === "digest" ? "Digest" : "AWS Signature V4"} auth: not supported on WebSocket nodes`)
      }
      Object.assign(queryParams, authQuery)
      url = appendQueryParams(url, queryParams)
      this.deps.http.validateWebSocketUrl(url)
    } catch (error) {
      if (error instanceof AuthError || error instanceof SafeUrlError) {
        throw new StreamHandshakeError(error.message, { method: "GET", url, [AUTH_QUERY]: Object.keys(authQuery) })
      }
      throw error
    }
    const outbound: WebsocketMessageToSend[] = ((config["messages"] as readonly WebsocketOutboundConfig[] | undefined) ?? []).map((message) => ({
      data: this.substituteVariables(message.data),
      type: message.type ?? "text",
      ...(message.delayMs === undefined ? {} : { delayMs: message.delayMs }),
    }))
    const dispatcher = this.deps.http.dispatcherFor(url.replace(/^ws/i, "http"), sslVerify)
    const subprotocols = (config["subprotocols"] as readonly string[] | undefined) ?? []
    return {
      adapter: new WebsocketAdapter({
        url, headers, signal, timeoutMs: timeout * 1000, dispatcher, subprotocols, messages: outbound,
      }),
      request: { method: "GET", url, [AUTH_QUERY]: Object.keys(authQuery) },
      maxMessages: (config["maxMessages"] as number | undefined) ?? 1,
      finishConditions: (config["finishConditions"] as readonly StreamFinishCondition[] | undefined) ?? [],
      extractors: config["extractors"] as Record<string, string> | undefined,
      unresolvedPlaceholders: collectUnresolvedPlaceholders([url, ...Object.values(headers), ...Object.values(queryParams), ...outbound.map((message) => message.data)]),
    }
  }

  /**
   * A gRPC server-streaming node. The request is resolved exactly as a unary
   * call's is; the adapter then opens the call and yields its decoded
   * responses, and the final status and trailers land on the result.
   */
  private async prepareGrpcStream(node: WorkflowNode, signal: AbortSignal): Promise<PreparedStream> {
    const prepared = await this.prepareGrpcCall(node, signal)
    if ("failure" in prepared) {
      const failure = prepared.failure
      throw new StreamHandshakeError(failure.error ?? "gRPC call could not be prepared", {
        method: "GRPC",
        url: String(failure["target"] ?? ""),
        ...(failure.statusCode === undefined ? {} : { statusCode: failure.statusCode }),
        ...(failure.headers === undefined ? {} : { headers: failure.headers }),
        ...(failure.body === undefined ? {} : { body: failure.body }),
      })
    }
    const { call, extractors, expectedStatus } = prepared
    const config = node.config ?? {}
    return {
      adapter: new GrpcStreamAdapter({
        connection: call.connection,
        source: call.source,
        service: call.service,
        method: call.method,
        message: call.message,
        metadata: call.metadata,
        deadlineMs: call.deadlineMs,
        signal,
        ...(expectedStatus === undefined ? {} : { expectedStatus }),
      }),
      request: { method: "GRPC", url: call.target, target: call.target, rpc: call.rpc },
      // A server stream naturally ends, so its default capture is the whole
      // call (bounded by the 1 MiB capture limit), not SSE's one-event probe.
      maxMessages: (config["maxMessages"] as number | undefined) ?? 1000,
      finishConditions: (config["finishConditions"] as readonly StreamFinishCondition[] | undefined) ?? [],
      extractors,
      unresolvedPlaceholders: call.unresolvedPlaceholders,
    }
  }

  private completeStreamNode(
    node: WorkflowNode,
    result: NodeResult,
    startedAt: string,
    secretRefs: readonly string[],
    extractors?: Record<string, string>,
  ): NodeResult {
    if (this.cancelSignal?.aborted && result.status !== "success") {
      return this.recordCancelledNode(node.nodeId, { ...result, type: node.type, startedAt, secretRefs })
    }
    const withExtractors = extractors
      ? { ...result, extractorOutcomes: this.extractVariables(node.nodeId, extractors, result) }
      : result
    const failed = withExtractors.status === "error" || withExtractors.status === "client_error" || withExtractors.status === "server_error"
    const completed: NodeResult = { ...withExtractors, type: node.type, startedAt, completedAt: this.deps.clock.isoNow(), secretRefs }
    this.results.set(node.nodeId, completed)
    this.updateNodeStatus(node.nodeId, failed ? "failed" : "passed", completed)
    if (failed) {
      this.hasFailures = true
      this.failedNodes.add(node.nodeId)
      if (!this.firstErrorMessage) this.firstErrorMessage = completed.error ?? `Node ${node.nodeId} failed`
    }
    return completed
  }

  /**
   * The one finish-rule evaluator for every stream node. Every path resolves
   * through `resolveExtractorPath` (dot paths and `$` JSONPath alike) against
   * the normalized message, whose text `data` is parsed as JSON when it can be.
   */
  private streamMessageMatches(message: StreamMessage, conditions: readonly StreamFinishCondition[]): boolean {
    let data: unknown = message["data"]
    if (typeof data === "string" && message["type"] !== "binary") {
      try {
        data = JSON.parse(data) as unknown
      } catch {
        // Non-JSON data is still matchable as the raw string.
      }
    }
    const value = { ...message, data }
    return conditions.every((condition) => {
      const expected = this.resolveAssertionExpected(toAssertionOperator(condition.operator), condition.expectedValue)
      if (expected.state === "unresolved-template") return false
      try {
        // A query path is rooted at the whole message; a dot path reads off the
        // same value. Both go through the shared resolver's grammar.
        const actual = isQueryPath(condition.path)
          ? this.resolveQueryPathValue(value, condition.path)
          : this.getNestedValue(value, condition.path)
        return this.compareValues(actual, condition.operator, expected.value)
      } catch {
        return false
      }
    })
  }

  private async traverseStreamCompleteEdges(
    node: WorkflowNode,
    nodes: Map<string, WorkflowNode>,
    edges: readonly WorkflowEdge[],
    cancelSignal: AbortSignal | undefined,
  ): Promise<void> {
    const completeEdges = edges.filter((edge) => edge.source === node.nodeId && edge.sourceHandle === "complete")
    const tasks = completeEdges.map(async (edge) => {
      const target = nodes.get(edge.target)
      if (!target) return
      if (target.type === "end") {
        this.updateNodeStatus(target.nodeId, "passed")
        return
      }
      await this.executeFromNode(target.nodeId, nodes, edges, cancelSignal)
    })
    await Promise.allSettled(tasks)
  }

  private abortStreamListeners(): void {
    for (const controller of this.streamListeners.values()) controller.abort()
  }

  private async waitForStreamTasks(): Promise<void> {
    while (this.streamTasks.size > 0) {
      await Promise.allSettled([...this.streamTasks])
    }
  }

  // -------------------- Delay --------------------

  private async executeDelay(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const config = node.config ?? {}
    const baseDurationMs = (config["duration"] as number | undefined) ?? 1000
    const jitter = config["jitter"] as { minMs?: number; maxMs?: number } | undefined
    const durationMs =
      jitter && jitter.maxMs !== undefined && jitter.minMs !== undefined && jitter.maxMs >= jitter.minMs
        ? jitter.minMs + Math.floor(this.deps.rng.next() * (jitter.maxMs - jitter.minMs + 1))
        : baseDurationMs

    if (this.deps.baseUrl) {
      return { status: "success", duration: 0, message: "Delayed for 0 ms (harness mode)" }
    }

    if (!(await waitFor(durationMs, cancelSignal))) return { status: "cancelled", duration: 0, message: "Delay cancelled" }
    return { status: "success", duration: durationMs, message: `Delayed for ${durationMs} ms` }
  }

  // -------------------- Assertion --------------------

  private async executeAssertion(node: WorkflowNode, edges: readonly WorkflowEdge[]): Promise<NodeResult> {
    const config = node.config ?? {}
    type AssertionDef = {
      readonly field?: string
      readonly path?: string
      readonly operator: string
      readonly expected?: unknown
      readonly expectedValue?: unknown
      readonly source?: string
    }

    const configured = config["assertions"]
    let assertions: readonly AssertionDef[] = Array.isArray(configured) ? configured as AssertionDef[] : []

    // Read compatibility for configs saved before assertions became an array.
    if (assertions.length === 0) {
      const path = (config["path"] as string | undefined) ?? (config["field"] as string | undefined)
      const operator = config["operator"] as string | undefined
      if (path !== undefined && operator !== undefined) {
        assertions = [{
          path,
          operator,
          expected: config["expected"],
          source: (config["source"] as string | undefined) ?? "prev",
        }]
      }
    }

    if (assertions.length === 0) {
      return {
        status: "success",
        assertionOutcome: "pass",
        message: "No assertions configured",
        assertionEvaluations: [],
      }
    }

    await this.prepareRules(assertions)
    const evaluations: AssertionEvaluation[] = []
    const failureMode = config["failureMode"] === "all" ? "all" : "first"
    let stopped = false

    for (let index = 0; index < assertions.length; index++) {
      const assertion = assertions[index]!
      if (stopped) {
        evaluations.push(this.buildSkippedAssertionEvaluation(index, assertion))
        continue
      }

      const evaluation = this.evaluateAssertion(index, assertion, () => this.resolveAssertionResponseSource(node.nodeId, edges), node.nodeId)
      evaluations.push(evaluation)
      if (evaluation.outcome === "fail" && failureMode === "first") stopped = true
    }

    const failedCount = evaluations.filter((evaluation) => evaluation.outcome === "fail").length
    if (failedCount > 0) {
      return {
        status: "failed",
        assertionOutcome: "fail",
        message: `Assertion failed: ${failedCount}/${assertions.length} rules failed`,
        assertionEvaluations: evaluations,
      }
    }

    return {
      status: "success",
      assertionOutcome: "pass",
      message: `All ${assertions.length} assertions passed`,
      assertionEvaluations: evaluations,
    }
  }

  /** One rule against the response `resolveSource` locates (an assertion node's upstream request, or a retrying node's own attempt). */
  private evaluateAssertion(
    ruleIndex: number,
    assertion: {
      readonly field?: string
      readonly path?: string
      readonly operator: string
      readonly expected?: unknown
      readonly expectedValue?: unknown
      readonly source?: string
      readonly ignorePaths?: readonly string[] | undefined
    },
    resolveSource: () => AssertionResponseSource,
    nodeId: string,
  ): AssertionEvaluation {
    const source = toAssertionSource(assertion.source)
    const path = assertion.path ?? assertion.field ?? ""
    const operator = toAssertionOperator(assertion.operator)
    const rawExpected = assertion.expectedValue !== undefined ? assertion.expectedValue : assertion.expected
    const expected = this.resolveAssertionExpected(operator, rawExpected)
    const base = {
      ruleIndex,
      source,
      path,
      operator,
      expectedState: expected.state,
      expectedType: expectedAssertionType(operator, expected.value),
    } as const

    if (expected.state === "unresolved-template") {
      return {
        ...base,
        sourceNodeId: null,
        actualState: "not-evaluated",
        actualType: null,
        outcome: "fail",
        reasonCode: "template-unresolved",
      }
    }

    let actual: unknown
    let sourceNodeId: string | null = null
    if (source === "variables") {
      actual = this.workflowVariables[path]
    } else {
      const resolution = resolveSource()
      if (resolution.state !== "resolved") {
        return {
          ...base,
          sourceNodeId: null,
          actualState: resolution.state,
          actualType: null,
          outcome: "fail",
          reasonCode: resolution.state === "ambiguous-source" ? "ambiguous-source" : "source-unavailable",
        }
      }

      sourceNodeId = resolution.nodeId
      actual = this.readAssertionActual(source, path, resolution.result)
    }

    const evaluated = { ...base, sourceNodeId, actualState: actual === undefined ? "missing" : "present", actualType: jsonValueType(actual) } as const
    return this.compareAssertion(evaluated, actual, expected.value, nodeId, assertion.ignorePaths)
  }

  /** The verdict on `actual` once it was read; `evaluated` is everything else the evaluation reports. */
  private compareAssertion(
    evaluated: Omit<AssertionEvaluation, "outcome" | "reasonCode" | "detail" | "schemaErrors">,
    actual: unknown,
    expected: unknown,
    nodeId: string,
    ignorePaths?: readonly string[],
  ): AssertionEvaluation {
    const operator = evaluated.operator
    if (operator === "matchesSnapshot") return this.compareSnapshotBaseline(evaluated, actual, nodeId, evaluated.ruleIndex, ignorePaths ?? [])
    try {
      const violations = operator === "matchesSchema" ? this.schemaCheck(actual, expected) : null
      const passed = violations ? violations.length === 0 : this.compareValues(actual, operator, expected)
      return {
        ...evaluated,
        outcome: passed ? "pass" : "fail",
        reasonCode: passed ? "passed" : "comparison-failed",
        ...(violations && violations.length > 0
          ? {
              detail: `${violations.length} schema violation${violations.length === 1 ? "" : "s"}`,
              schemaErrors: violations.slice(0, MAX_SCHEMA_VIOLATIONS),
            }
          : {}),
      }
    } catch (error) {
      return {
        ...evaluated,
        outcome: "fail",
        reasonCode: "comparison-error",
        // The engine's own words for a bad pattern or schema; they carry the rule's text, not the response's.
        ...(error instanceof Error ? { detail: this.maskThenCut(error.message, 300) } : {}),
      }
    }
  }

  /**
   * The `matchesSnapshot` verdict: compare the response with its baseline, or
   * record one when the rule has none yet or the run asked to update them. A
   * missing store is a failure, not a silent pass — a rule that cannot compare
   * has not checked anything.
   */
  private compareSnapshotBaseline(
    evaluated: Omit<AssertionEvaluation, "outcome" | "reasonCode" | "detail" | "schemaErrors">,
    actual: unknown,
    nodeId: string,
    ruleIndex: number,
    ignorePaths: readonly string[],
  ): AssertionEvaluation {
    const store = this.deps.snapshots
    const workflowId = this.deps.workflowId
    if (store === undefined || workflowId === undefined) {
      return { ...evaluated, outcome: "fail", reasonCode: "comparison-error", detail: "Snapshot storage is unavailable for this run" }
    }
    // A baseline is stored, and with the CLI committed, so it holds what run
    // history would. Both sides are masked with this run's secrets, so a value
    // that became a secret after the baseline was recorded still matches.
    const mask = this.masker
    const value = mask(snapshotValue(actual), true)
    const baseline = store.read(workflowId, nodeId, ruleIndex)
    if (baseline === undefined || this.deps.updateSnapshots === true) {
      store.write(workflowId, nodeId, ruleIndex, value, this.deps.clock.isoNow())
      return {
        ...evaluated,
        outcome: "pass",
        reasonCode: "passed",
        detail: baseline === undefined ? "Snapshot recorded" : "Snapshot updated",
      }
    }
    let comparison
    try {
      comparison = compareSnapshot(mask(baseline.value, true), value, ignorePaths)
    } catch (error) {
      return { ...evaluated, outcome: "fail", reasonCode: "comparison-error", detail: error instanceof Error ? this.maskThenCut(error.message, 300) : "Invalid ignore path" }
    }
    if (comparison.equal) {
      return { ...evaluated, outcome: "pass", reasonCode: "passed", detail: "Snapshot matched" }
    }
    const first = comparison.differences[0]
    return {
      ...evaluated,
      outcome: "fail",
      reasonCode: "comparison-failed",
      detail: `Snapshot differs in ${comparison.differenceCount} place${comparison.differenceCount === 1 ? "" : "s"}${first === undefined ? "" : ` (first: ${first.path})`}`,
      schemaErrors: comparison.differences.map((difference) => ({ path: difference.path, message: describeSnapshotDifference(difference) })).slice(0, MAX_SCHEMA_VIOLATIONS),
    }
  }

  /** The value a rule on a response `source` reads from `result`. */
  private readAssertionActual(source: AssertionSource, path: string, result: NodeResult): unknown {
    if (source === "prev") {
      // A `$`-prefixed path is JSONPath rooted at the node result; a dot path
      // is read the same way (see `readResponseValue`). Both address the same value.
      if (isQueryPath(path)) {
        const resolution = resolveExtractorPath(result, path)
        return resolution.failureReason === null ? resolution.value : undefined
      }
      return this.readResponseValue(result, path)
    }
    if (source === "headers") return this.getResponseHeader(result, path)
    if (source === "cookies") return this.getResponseCookie(result, path)
    return result.statusCode
  }

  /**
   * The value a dot path addresses on a node result — the one reading shared by
   * an assertion rule and a merge branch condition.
   *
   * A `response.`-prefixed path reads the result's response object first, since
   * that is where a gRPC status and a SOAP fault live (`result.status` is the
   * node's own "success"/"error"). Only when the response object has no such
   * field does it fall back to the top-level result, so fields that exist only
   * there (`response.duration`) still resolve. A path with no prefix reads the
   * result directly, so `body.x`, `statusCode` and `headers.x` keep working.
   */
  private readResponseValue(result: NodeResult, path: string): unknown {
    if (!path.startsWith("response.")) return this.getNestedValue(result, path)
    const field = path.slice("response.".length)
    const fromResponse = this.getNestedValue(result.response, field)
    return fromResponse === undefined ? this.getNestedValue(result, field) : fromResponse
  }

  /** Loads the regex sandbox when one of `rules` matches a regular expression (a schema may hold `pattern`s). */
  private async prepareRules(rules: readonly { readonly operator?: string }[]): Promise<void> {
    if (this.regex === null && rules.some((rule) => rule.operator === "matches" || rule.operator === "notMatches" || rule.operator === "matchesSchema")) {
      this.regex = await RegexSandbox.load()
    }
  }

  /** Where `actual` breaks `schema`; empty when it matches. A missing value is one violation. Throws on a schema that is not one. */
  private schemaCheck(actual: unknown, schema: unknown): SchemaViolation[] {
    if (actual === undefined) return [{ path: "", message: "Value is missing." }]
    if (this.regex === null) throw new Error("Regular expressions were not loaded for this rule")
    let validator = this.schemaValidators.get(schema)
    if (validator === undefined) {
      const parsed = parseSchemaValue(schema)
      if (parsed === null) throw new Error("Expected value is not a JSON Schema object")
      validator = compileSchema(parsed)
      this.schemaValidators.set(schema, validator)
    }
    return schemaViolations(validator, actual, this.regex)
  }

  private buildSkippedAssertionEvaluation(
    ruleIndex: number,
    assertion: {
      readonly field?: string
      readonly path?: string
      readonly operator: string
      readonly expected?: unknown
      readonly expectedValue?: unknown
      readonly source?: string
    },
  ): AssertionEvaluation {
    const operator = toAssertionOperator(assertion.operator)
    const rawExpected = assertion.expectedValue !== undefined ? assertion.expectedValue : assertion.expected
    const expected = this.resolveAssertionExpected(operator, rawExpected)
    return {
      ruleIndex,
      source: toAssertionSource(assertion.source),
      path: assertion.path ?? assertion.field ?? "",
      operator,
      sourceNodeId: null,
      expectedState: expected.state,
      expectedType: expectedAssertionType(operator, expected.value),
      actualState: "not-evaluated",
      actualType: null,
      outcome: "skipped",
      reasonCode: "skipped-after-failure",
    }
  }

  private resolveAssertionExpected(
    operator: AssertionOperator,
    rawExpected: unknown,
  ): {
    readonly state: AssertionEvaluation["expectedState"]
    readonly value: unknown
  } {
    if (operator === "exists" || operator === "notExists") {
      return { state: "not-required", value: undefined }
    }
    if (typeof rawExpected !== "string" || !rawExpected.includes("{{")) {
      return { state: "literal", value: rawExpected }
    }
    const value = this.substituteVariables(rawExpected)
    return value.includes("{{")
      ? { state: "unresolved-template", value: undefined }
      : { state: "resolved-template", value }
  }

  // fallow-ignore-next-line complexity -- this breadth-first walk must distinguish missing, ambiguous, and completed response sources before an assertion can safely read prior output.
  private resolveAssertionResponseSource(
    assertionNodeId: string,
    edges: readonly WorkflowEdge[],
  ): AssertionResponseSource {
    const queue = edges.filter((edge) => edge.target === assertionNodeId).map((edge) => edge.source)
    const visited = new Set<string>()
    const sourceIds = new Set<string>()

    while (queue.length > 0) {
      const nodeId = queue.shift()!
      if (visited.has(nodeId)) continue
      visited.add(nodeId)
      const node = this.workflowNodes.get(nodeId)
      if (isResponseNodeType(node?.type)) {
        sourceIds.add(nodeId)
        continue
      }
      for (const edge of edges) {
        if (edge.target === nodeId) queue.push(edge.source)
      }
    }

    if (sourceIds.size !== 1) {
      return { state: sourceIds.size > 1 ? "ambiguous-source" : "source-unavailable" }
    }
    const nodeId = [...sourceIds][0]!
    const result = this.results.get(nodeId)
    return result !== undefined && isResponseNodeType(result.type)
      ? { state: "resolved", nodeId, result }
      : { state: "source-unavailable" }
  }

  /** Case-insensitive lookup of a response header value. */
  private getResponseHeader(result: NodeResult, name: string): string | undefined {
    const headers = result.headers ?? result.response?.headers ?? {}
    const target = name.trim().toLowerCase()
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) return value
    }
    return undefined
  }

  /** Value of a Set-Cookie cookie by name, from the last response (one Set-Cookie per line, see `toHeaderRecord`). */
  private getResponseCookie(result: NodeResult, name: string): string | undefined {
    const raw = this.getResponseHeader(result, "set-cookie")
    if (!raw) return undefined
    const target = name.trim()
    for (const part of raw.split("\n")) {
      const pair = part.split(";")[0] ?? ""
      const eq = pair.indexOf("=")
      if (eq === -1) continue
      if (pair.slice(0, eq).trim() === target) return pair.slice(eq + 1).trim()
    }
    return undefined
  }

  private compareValues(actual: unknown, operator: string, expected: unknown): boolean {
    if (operator === "exists") return actual !== null && actual !== undefined
    if (operator === "notExists") return actual === null || actual === undefined
    if (operator === "matches" || operator === "notMatches") {
      // A missing value neither matches nor fails to: the rule fails either way.
      if (actual === null || actual === undefined) return false
      if (this.regex === null) throw new Error("Regular expressions were not loaded for this rule")
      const text = typeof actual === "object" ? JSON.stringify(actual) : String(actual)
      return this.regex.test(String(expected), text) === (operator === "matches")
    }
    if (operator === "type") return valueHasType(actual, expected)
    if (operator === "matchesSchema") return this.schemaCheck(actual, expected).length === 0
    if (operator === "equals" && (actual == null || expected == null)) return actual === expected
    if (operator === "notEquals" && (actual == null || expected == null)) return actual !== expected

    if (operator === "count") {
      let actualCount: number
      if (Array.isArray(actual) || typeof actual === "string") {
        actualCount = actual.length
      } else if (typeof actual === "object" && actual !== null) {
        actualCount = Object.keys(actual).length
      } else {
        actualCount = actual !== null && actual !== undefined ? Number(actual) : 0
      }
      const expectedCount = expected !== null && expected !== undefined ? Number(expected) : 0
      return actualCount === expectedCount
    }

    if (Array.isArray(actual) || (typeof actual === "object" && actual !== null && !Array.isArray(actual))) {
      if (["gt", "gte", "lt", "lte", "equals", "notEquals"].includes(operator)) {
        actual = Array.isArray(actual) ? actual.length : Object.keys(actual).length
      }
    }

    let expectedNum: number | null = null
    let actualNum: number | null = null
    try {
      if (expected !== null && expected !== undefined) {
        const n = Number(expected)
        if (!Number.isNaN(n)) expectedNum = n
      }
      if (actual !== null && actual !== undefined) {
        const n = Number(actual)
        if (!Number.isNaN(n)) actualNum = n
      }
    } catch {
      expectedNum = null
      actualNum = null
    }

    const actualStr = actual !== null && actual !== undefined ? String(actual) : ""
    const expectedStr = expected !== null && expected !== undefined ? String(expected) : ""

    switch (operator) {
      case "equals":
        if (expectedNum !== null && actualNum !== null) return actualNum === expectedNum
        return actualStr === expectedStr
      case "notEquals":
        if (expectedNum !== null && actualNum !== null) return actualNum !== expectedNum
        return actualStr !== expectedStr
      case "contains":
        return actualStr.includes(expectedStr)
      case "notContains":
        return !actualStr.includes(expectedStr)
      case "gt":
        return expectedNum !== null && actualNum !== null && actualNum > expectedNum
      case "gte":
        return expectedNum !== null && actualNum !== null && actualNum >= expectedNum
      case "lt":
        return expectedNum !== null && actualNum !== null && actualNum < expectedNum
      case "lte":
        return expectedNum !== null && actualNum !== null && actualNum <= expectedNum
      default:
        throw new Error(`Unknown operator: ${operator}`)
    }
  }

  // -------------------- Merge --------------------

  private async executeMerge(node: WorkflowNode, edges: readonly WorkflowEdge[], cancelSignal?: AbortSignal): Promise<NodeResult> {
    const config = node.config ?? {}
    const mergeStrategy = (config["mergeStrategy"] as string | undefined) ?? "all"
    const nodeId = node.nodeId

    if (this.mergeCompleted.has(nodeId)) {
      return { status: "success", mergedByOther: true }
    }

    const incomingEdges = edges.filter((e) => e.target === nodeId)
    const predecessorNodeIds = incomingEdges.map((e) => e.source)
    // On a rerun a predecessor outside the scope never runs: its seeded result
    // is all it will ever have, and without a passing one it counts as failed.
    const settledBySource = (id: string): boolean => this.resumeScope !== null && !this.resumeScope.has(id)
    const waitingOn = (): string[] =>
      predecessorNodeIds.filter((id) => !this.results.has(id) && !this.failedNodes.has(id) && !settledBySource(id))

    if (mergeStrategy === "all" || mergeStrategy === "conditional") {
      let missing = waitingOn()
      if (missing.length > 0) {
        const maxWait = 30000
        const waitInterval = 100
        let elapsed = 0
        while (missing.length > 0 && elapsed < maxWait && !cancelSignal?.aborted) {
          await new Promise((resolve) => setTimeout(resolve, waitInterval))
          elapsed += waitInterval
          missing = waitingOn()
        }
        if (cancelSignal?.aborted) throw new Error("Merge cancelled")
        if (missing.length > 0) {
          throw new Error(`Timeout waiting for predecessors: ${missing.join(", ")}`)
        }
      }

      const failed = predecessorNodeIds.filter((id) =>
        this.failedNodes.has(id) || (settledBySource(id) && this.results.get(id)?.status !== "success"))
      if (failed.length > 0) {
        throw new Error(`Cannot merge: ${failed.length} predecessor(s) failed`)
      }
    } else if (mergeStrategy === "first") {
      // The first branch to finish reaches the merge first, because branches
      // run concurrently and a merge is entered by the branch that arrives.
      // Nothing is awaited here: a predecessor that already settled — pass or
      // a failure it was allowed to continue past — is enough, so this
      // continues on the first branch to complete rather than on the first to
      // succeed. The other branches keep running; their later arrivals take
      // the `mergedByOther` return above.
      const completed = predecessorNodeIds.filter((id) => this.results.has(id))
      if (completed.length === 0) {
        throw new Error(`All ${predecessorNodeIds.length} branches failed or timed out`)
      }
    }

    if (mergeStrategy === "conditional") {
      this.evaluateMergeConditions(config, predecessorNodeIds, edges)
    }

    this.mergeCompleted.add(nodeId)

    const predecessorResults = this.mergeBranchResults(nodeId, edges)
    this.branchResults.set(nodeId, predecessorResults)

    return {
      status: "success",
      message: `Merged ${predecessorResults.length} branches using '${mergeStrategy}' strategy`,
      mergeStrategy,
      branchCount: predecessorResults.length,
    }
  }

  // -------------------- Call Workflow --------------------

  /**
   * Runs a target workflow in-process to completion and maps its outputs back
   * onto the caller's variable scope.
   *
   * The sub-execution gets its own Run row against the *target* workflow (via
   * `deps.subRun`), so opening the callee and clicking History shows what
   * actually happened inside a failed call. Its node statuses and per-node
   * results land on that child run — they used to be written onto the caller's
   * run under node ids that don't exist in the caller's graph.
   *
   * The caller's own node result still carries the summary only (status,
   * node/failure counts, output variable names, child run id), never the
   * sub-workflow's raw per-node results: those carry unredacted
   * request/response detail, and the caller's `sanitizeRunResults` pass only
   * walks its own top-level results array.
   */
  private async executeCallWorkflow(node: WorkflowNode, cancelSignal?: AbortSignal): Promise<NodeResult> {
    const config = (node.config ?? {}) as WorkflowCallConfig
    const targetWorkflowId = config.targetWorkflowId
    if (!targetWorkflowId) {
      return { status: "error", error: "Call workflow node has no target workflow configured" }
    }
    if (!this.deps.resolveWorkflow) {
      return { status: "error", error: "Sub-workflow execution is not available in this context" }
    }
    if (this.callDepth >= WorkflowExecutor.MAX_CALL_DEPTH) {
      return { status: "error", error: "Call workflow recursion depth exceeded" }
    }
    const target = this.deps.resolveWorkflow(targetWorkflowId)
    if (!target) {
      const name = config.targetWorkflowName ? ` '${config.targetWorkflowName}'` : ""
      return { status: "error", error: `Called workflow${name} not found` }
    }

    const inputMapping = config.inputMapping ?? {}
    const outputMapping = config.outputMapping ?? {}

    return config.forEach
      ? this.executeForEach(targetWorkflowId, target, inputMapping, outputMapping, config.forEach, cancelSignal)
      : this.executeSingleCall(targetWorkflowId, target, inputMapping, outputMapping, cancelSignal)
  }

  /**
   * Run the target once, mapping inputs in and outputs back out. This is the
   * pre-for-each path: one child run, one summary. `forEach` calls reuse the
   * same per-iteration mechanics via `runChildIteration`.
   */
  private async executeSingleCall(
    targetWorkflowId: string,
    target: ResolvedSubWorkflow,
    inputMapping: Record<string, string>,
    outputMapping: Record<string, string>,
    cancelSignal?: AbortSignal,
  ): Promise<NodeResult> {
    const input = this.resolveInputVariables(inputMapping)
    if ("error" in input) return { status: "error", error: input.error }
    const { output, runId } = await this.runChildIteration(targetWorkflowId, target, input.variables, true, cancelSignal)
    const childOutput = output

    for (const [callerVarName, subVarName] of Object.entries(outputMapping)) {
      if (subVarName in childOutput.extractedVariables) {
        this.workflowVariables[callerVarName] = childOutput.extractedVariables[subVarName]
      }
    }

    const targetLabel = target.name || "Untitled"
    const subWorkflow = {
      workflowId: targetWorkflowId,
      ...(runId ? { runId } : {}),
      status: childOutput.status,
      nodeCount: target.nodes.length,
      failedNodeCount: childOutput.failedNodes.length,
      outputVariableNames: Object.keys(outputMapping),
      ...subWorkflowWarnings(targetLabel, childOutput.results),
    }
    if (childOutput.status === "passed") {
      return { status: "success", message: `Sub-workflow ${targetLabel} completed`, subWorkflow }
    }
    if (childOutput.status === "cancelled") {
      return { status: "cancelled", message: `Sub-workflow ${targetLabel} cancelled`, subWorkflow }
    }
    // The failure text is the node's `error`, not a message: it must reach the
    // stored run record (and with it CLI reporters and MCP evidence), which
    // only `error` does. `message` never survived `buildRunResult`.
    return {
      status: "error",
      error: this.subWorkflowFailureMessage(targetLabel, target, childOutput),
      subWorkflow,
    }
  }

  /**
   * The Call Workflow node's failure text: the first node that failed inside
   * the callee, named by its label (or id) with that node's own error or the
   * status it failed on, plus a count of any others. "Failed in 2 node(s)" left
   * the caller unable to tell which step broke or why.
   */
  private subWorkflowFailureMessage(targetLabel: string, target: ResolvedSubWorkflow, childOutput: ExecutorOutput): string {
    const failedNodeId = childOutput.failedNodes[0]
    if (failedNodeId === undefined) {
      return `Sub-workflow ${targetLabel} failed${childOutput.failureMessage ? `: ${this.maskThenCut(childOutput.failureMessage, 300)}` : ""}`
    }
    const stepName = target.nodes.find((node) => node.nodeId === failedNodeId)?.label || failedNodeId
    const result = childOutput.results.find((entry) => entry.nodeId === failedNodeId)
    const cause = this.maskThenCut([this.failedNodeCause(result), result?.redirectWarning].filter(Boolean).join(". "), 300)
    const others = childOutput.failedNodes.length - 1
    return `Sub-workflow ${targetLabel} failed at "${stepName}": ${cause}${others > 0 ? ` (+${others} more)` : ""}`
  }

  /**
   * Why a child node failed, read from its recorded result: its own `error`,
   * else its failed assertion count, else the status it failed on — an
   * http-request node that failed on 401 records no `error`, only the code, and
   * "no error reported" told the caller nothing. `Status 401` is the CLI
   * reporter's wording for the same node, so the two reports agree.
   */
  private failedNodeCause(result: RunResult | undefined): string {
    if (result?.error) return result.error
    const failedRules = result?.assertions?.filter((assertion) => assertion.outcome === "fail").length ?? 0
    if (failedRules > 0) return `${failedRules} assertion${failedRules === 1 ? "" : "s"} failed`
    const response = isJsonRecord(result?.response) ? result.response : undefined
    // gRPC answers with a status *name* (`UNAVAILABLE`) and its message;
    // `statusCode` beside it is the numeric code, which reads worse.
    const status = response?.["status"]
    if (typeof status === "string" && status !== "") {
      const message = response?.["statusMessage"]
      return typeof message === "string" && message !== "" ? `${status}: ${message}` : status
    }
    const statusCode = response?.["statusCode"]
    return typeof statusCode === "number" ? `Status ${statusCode}` : "no error reported"
  }

  /**
   * Run the target once per item in `forEach.items`, bounded by the iteration
   * cap and `concurrency`, and collect each output variable into an array in
   * item order.
   *
   * The node passes only when every iteration passes. With `stopOnFailure`
   * (the default) it stops starting new iterations at the first failure;
   * otherwise it runs every item and the summary reports how many failed. Each
   * iteration is its own sub-run of the target, recorded via `deps.subRun`, so
   * the callee's History holds one entry per item.
   */
  private async executeForEach(
    targetWorkflowId: string,
    target: ResolvedSubWorkflow,
    inputMapping: Record<string, string>,
    outputMapping: Record<string, string>,
    forEach: WorkflowCallForEachConfig,
    cancelSignal?: AbortSignal,
  ): Promise<NodeResult> {
    const items = this.resolveItems(forEach.items)
    if (items === null) {
      return { status: "error", error: "For-each items did not resolve to an array" }
    }
    if (!forEach.itemVariable?.trim()) {
      return { status: "error", error: "For-each item variable is required" }
    }
    const capped = items.slice(0, WORKFLOW_CALL_FOR_EACH_MAX_ITERATIONS)
    const concurrency = Math.min(
      Math.max(Math.trunc(forEach.concurrency ?? 1), 1),
      WORKFLOW_CALL_FOR_EACH_MAX_CONCURRENCY,
    )
    const stopOnFailure = forEach.stopOnFailure ?? true
    // Iterations share the run's one page, so concurrent ones would drive it at once.
    if (concurrency > 1 && this.workflowReachesBrowser(targetWorkflowId)) {
      return {
        status: "error",
        error: `${BROWSER_STEP_PREFIX} a for-each with concurrency above 1 cannot call a workflow with browser steps; set concurrency to 1`,
      }
    }

    // The input mapping is resolved once in the caller's context: it does not
    // depend on the item, which arrives through the item/index variables.
    const baseInput = this.resolveInputVariables(inputMapping)
    if ("error" in baseInput) return { status: "error", error: baseInput.error }

    const outcomes: ForEachIterationOutcome[] = []
    let cancelled = false
    let stopRequested = false
    let nextIndex = 0

    const worker = async (): Promise<void> => {
      while (!stopRequested && !cancelled && !cancelSignal?.aborted) {
        const index = nextIndex
        nextIndex += 1
        if (index >= capped.length) return

        const inputVariables = { ...baseInput.variables }
        if (forEach.itemVariable) inputVariables[forEach.itemVariable] = capped[index]
        if (forEach.indexVariable) inputVariables[forEach.indexVariable] = index

        const { output, runId } = await this.runChildIteration(targetWorkflowId, target, inputVariables, false, cancelSignal)
        const outcome: ForEachIterationOutcome = {
          index,
          status: output.status,
          output,
          ...(runId ? { runId } : {}),
        }
        outcomes[index] = outcome
        if (outcome.status === "cancelled") {
          cancelled = true
          stopRequested = true
        } else if (outcome.status === "failed" && stopOnFailure) {
          stopRequested = true
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, capped.length) }, () => worker()),
    )

    // Collect output variables into arrays in item order; a slot is `null`
    // where an iteration did not run (early stop/cancel) or did not produce
    // the variable.
    for (const callerVarName of Object.keys(outputMapping)) {
      const collected: unknown[] = []
      for (let i = 0; i < capped.length; i++) {
        const outcome = outcomes[i]
        const value = outcome?.output?.extractedVariables[outputMapping[callerVarName]!]
        collected.push(value === undefined ? null : value)
      }
      this.workflowVariables[callerVarName] = collected
    }

    const iterations = outcomes.filter((o): o is ForEachIterationOutcome => o !== undefined)
    const failedCount = iterations.filter((o) => o.status === "failed").length
    const ranCount = iterations.length
    const allPassed = failedCount === 0 && ranCount === capped.length

    const targetLabel = target.name || "Untitled"
    const summary = (): NonNullable<NodeResult["subWorkflow"]> => ({
      workflowId: targetWorkflowId,
      status: cancelled ? "cancelled" : allPassed ? "passed" : "failed",
      nodeCount: target.nodes.length,
      failedNodeCount: 0,
      outputVariableNames: Object.keys(outputMapping),
      ...subWorkflowWarnings(targetLabel, iterations.flatMap((o) => o.output.results)),
      forEach: {
        itemCount: capped.length,
        ranCount,
        failedCount,
        iterations: iterations.map((o) => ({
          index: o.index,
          ...(o.runId ? { runId: o.runId } : {}),
          status: o.status,
        })),
      },
    })

    if (cancelled) {
      return { status: "cancelled", message: `Sub-workflow ${targetLabel} cancelled`, subWorkflow: summary() }
    }
    if (allPassed) {
      return {
        status: "success",
        message: `Sub-workflow ${targetLabel} completed ${ranCount} iteration(s)`,
        subWorkflow: summary(),
      }
    }
    const firstFailed = iterations.find((o) => o.status === "failed")
    // The failure text is the node's `error` so it reaches the stored run
    // record and every evidence read; see `executeSingleCall`.
    const failure = stopOnFailure
      ? `Sub-workflow ${targetLabel} failed in iteration ${(firstFailed?.index ?? 0) + 1}`
      : `Sub-workflow ${targetLabel}: ${failedCount} of ${ranCount} iteration(s) failed`
    return { status: "error", error: failure, subWorkflow: summary() }
  }

  /**
   * Run the target once as a child, returning its output and the child run id.
   * Never rejects: an unexpected throw is folded into a `failed` outcome, and
   * the child run row is always finished.
   */
  private async runChildIteration(
    targetWorkflowId: string,
    target: ResolvedSubWorkflow,
    inputVariables: Record<string, unknown>,
    // A run's video shows a for-each call as one step, never the steps inside it.
    inVideo: boolean,
    cancelSignal?: AbortSignal,
  ): Promise<{ output: ExecutorOutput; runId?: string }> {
    const sub = this.deps.subRun?.begin(targetWorkflowId)
    const { saveFootage, ...deps } = sub?.deps ?? this.deps
    const childExecutor = new WorkflowExecutor({
      ...deps,
      ...(inVideo && saveFootage !== undefined ? { saveFootage } : {}),
      cookieJar: this.cookieJar,
      browserSession: this.browserSession,
    })
    childExecutor.callDepth = this.callDepth + 1
    let output: ExecutorOutput | undefined
    try {
      output = await childExecutor.executeWorkflow(
        {
          nodes: target.nodes,
          edges: target.edges,
          variables: { ...(target.variables ?? {}), ...inputVariables },
        },
        {
          ...(sub ? { runId: sub.runId } : {}),
          ...(cancelSignal ? { cancelSignal } : {}),
        },
      )
    } catch (error) {
      // `executeWorkflow` only rethrows non-StopBranch errors; treat them as a
      // failed child so the node's summary counts them rather than bubbling a
      // half-finished run to the caller.
      output = this.syntheticFailureOutput(error)
    } finally {
      // Runs on the throw path too, or a cancelled/erroring sub-execution
      // leaves its run row stuck in `running` until the next startup reconcile.
      if (sub) this.deps.subRun?.finish(sub.runId, output)
    }
    return { output: output ?? this.syntheticFailureOutput(undefined), ...(sub ? { runId: sub.runId } : {}) }
  }

  /** An `ExecutorOutput` standing in for a child that threw before producing one. */
  private syntheticFailureOutput(error: unknown): ExecutorOutput {
    return {
      status: "failed",
      startedAt: this.deps.clock.isoNow(),
      nodeStatuses: {},
      extractedVariables: {},
      outputs: {},
      results: [],
      failedNodes: [],
      failureMessage: error instanceof Error ? error.message : String(error),
    }
  }

  /**
   * Resolve an input mapping in the caller's context. Secrets are disallowed
   * here so a secret value is never downgraded into a plain child variable
   * when the child can already reach it directly and more safely via
   * {{secrets.*}}.
   *
   * A placeholder that does not resolve in the caller fails the call here,
   * naming the key: passed on as literal text it only failed later, inside
   * the child, as if the mapping had never arrived. A value that is exactly
   * one placeholder passes the raw value, so an object, array, number or
   * boolean keeps its type; a mixed template is text.
   */
  private resolveInputVariables(
    inputMapping: Record<string, string>,
  ): { readonly variables: Record<string, unknown> } | { readonly error: string } {
    const inputVariables: Record<string, unknown> = {}
    for (const [targetVarName, sourceExpr] of Object.entries(inputMapping)) {
      let unresolved: string | undefined
      const text = sourceExpr.replace(PLACEHOLDER_RE, (placeholder) => {
        const value = this.substituteVariables(placeholder, { allowSecrets: false })
        if (value === placeholder) unresolved ??= placeholder
        return value
      })
      if (unresolved !== undefined) return { error: `inputMapping.${targetVarName}: ${unresolved} is not set in the caller` }
      const single = /^\{\{([^}]+)\}\}$/.exec(sourceExpr.trim())
      const raw = single ? this.resolvePlaceholderValue(single[1]!.trim()) : undefined
      inputVariables[targetVarName] = raw ?? text
    }
    return { variables: inputVariables }
  }

  /**
   * Resolve `forEach.items`: a single `{{...}}` placeholder whose value is an
   * array, or a JSON array literal. Returns `null` when neither yields an
   * array.
   */
  private resolveItems(expr: string | undefined): readonly unknown[] | null {
    if (!expr) return null
    const trimmed = expr.trim()
    if (trimmed.startsWith("$")) {
      // JSONPath rooted at `{ variables, env, data, <nodeId>: result }`, the
      // same names the placeholders use: `$.variables.ids`, `$.fetch.response.body.items`.
      const root: Record<string, unknown> = {
        ...Object.fromEntries(this.results),
        variables: this.workflowVariables,
        env: this.environmentVariables,
        data: this.deps.data ?? {},
      }
      const resolution = resolveExtractorPath(root, trimmed)
      return resolution.failureReason === null && Array.isArray(resolution.value) ? resolution.value : null
    }
    const single = /^\{\{([^}]+)\}\}$/.exec(trimmed)
    if (single) {
      const value = this.resolvePlaceholderValue(single[1]!.trim())
      return Array.isArray(value) ? value : null
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  /** The raw (un-stringified) value a `{{...}}` path resolves to, or undefined. */
  private resolvePlaceholderValue(varPath: string): unknown {
    const scope = /^(env|variables|data)\.(.*)$/s.exec(varPath)
    if (scope) return this.readScopedValue(scope[1]!, scope[2]!)
    if (isPrevReference(varPath)) {
      const entry = this.prevEntry(varPath)
      if (entry === undefined) return undefined
      const value = readDotPath(entry.result, entry.path)
      this.refuseUnreadableSeed(entry.nodeId, entry.result, `{{${varPath}}}`, isMasked(value))
      return value
    }
    const { nodeId, path } = splitNodePath(varPath)
    const nodeResult = this.results.get(nodeId)
    if (nodeResult === undefined) return undefined
    const value = readDotPath(nodeResult, path)
    this.refuseUnreadableSeed(nodeId, nodeResult, `{{${varPath}}}`, isMasked(value))
    return value
  }

  /**
   * The raw value `path` (`case.title`, `items[0].id`) addresses in a scope
   * map (`env`, `variables`, `data`), or undefined. A variable masked in a
   * rerun's source run and not set since is refused, not read.
   */
  private readScopedValue(scopeName: string, path: string): unknown {
    const name = /^[^.[]*/.exec(path)![0]
    // An empty path (`{{variables.}}`) or a path with no root name
    // (`{{variables.[0]}}`) names no value: read as written rather than
    // handing back the whole scope.
    if (name === "") return undefined
    if (scopeName === "variables" && this.maskedSeedVariables.has(name) && !(name in this.workflowVariables)) {
      throw new Error(`${RERUN_REFUSED} {{variables.${name}}} was masked in the source run. Rerun from the node that sets it, or run the whole workflow.`)
    }
    const root = scopeName === "env" ? this.environmentVariables : scopeName === "variables" ? this.workflowVariables : this.deps.data
    return readDotPath(root, path)
  }

  /**
   * Gate a conditional merge: throws if the saved branch conditions do not
   * pass under the configured AND/OR logic. branchIndex is the zero-based
   * position in the incoming-edge order (matching the panel's "Branch index").
   */
  private evaluateMergeConditions(
    config: Record<string, unknown>,
    predecessorNodeIds: readonly string[],
    edges: readonly WorkflowEdge[],
  ): void {
    const raw = config["conditions"]
    const conditions = Array.isArray(raw)
      ? (raw as Array<{ branchIndex?: number; field?: string; operator?: string; value?: unknown }>)
      : []
    if (conditions.length === 0) return

    const branchResults = predecessorNodeIds.map((predId) =>
      this.results.get(this.findDataProducingAncestor(predId, edges)),
    )

    const outcome = (condition: (typeof conditions)[number]): boolean => {
      const branch = branchResults[condition.branchIndex ?? 0]
      if (!branch) return false
      const actual = this.readResponseValue(branch, condition.field ?? "")
      const expected = this.substituteVariables(String(condition.value ?? ""))
      try {
        return this.compareValues(actual, condition.operator ?? "equals", expected)
      } catch {
        return false
      }
    }

    const logic = config["conditionLogic"] === "AND" ? "AND" : "OR"
    const outcomes = conditions.map(outcome)
    const passed = logic === "AND" ? outcomes.every(Boolean) : outcomes.some(Boolean)
    if (!passed) {
      throw new Error(`Conditional merge gate not satisfied (${logic}): branch conditions did not match`)
    }
  }

  /** The response each branch into a merge carried, in incoming-edge order. */
  private mergeBranchResults(nodeId: string, edges: readonly WorkflowEdge[]): Array<readonly [string, NodeResult]> {
    const branches: Array<readonly [string, NodeResult]> = []
    for (const edge of edges) {
      if (edge.target !== nodeId) continue
      const dataNodeId = this.findDataProducingAncestor(edge.source, edges)
      const result = this.results.get(dataNodeId)
      if (result && isResponseNodeType(result.type)) branches.push([dataNodeId, result])
    }
    return branches
  }

  private findDataProducingAncestor(nodeId: string, edges: readonly WorkflowEdge[]): string {
    const visited = new Set<string>()
    const visit = (id: string): string => {
      if (visited.has(id)) return id
      visited.add(id)
      const result = this.results.get(id)
      if (result && isResponseNodeType(result.type)) return id
      const incoming = edges.filter((e) => e.target === id)
      if (incoming.length === 0) return id
      if (incoming.length === 1) return visit(incoming[0]!.source)
      return id
    }
    return visit(nodeId)
  }

  // -------------------- Template substitution --------------------

  /**
   * Resolve every `{{...}}` placeholder in `text`. With `json`, `text` is a JSON
   * template and a placeholder inside a string literal is JSON-escaped (see
   * `substituteJsonTemplate`).
   */
  private substituteVariables(text: string, options: { allowSecrets?: boolean; json?: boolean } = {}): string {
    const allowSecrets = options.allowSecrets ?? true

    const resolve = (match: string, rawPath: string): string => {
      const varPath = rawPath.trim()

      const called = this.callPlaceholderFunction(varPath)
      if (called !== undefined) return called

      // Secrets
      if (varPath.startsWith("secrets.")) {
        if (!allowSecrets) {
          throw new Error("Secret substitution not allowed in URL/query/path contexts")
        }
        const value = this.deps.secrets?.[varPath.slice(8)]
        return value !== undefined ? value : match
      }

      // Environment variables, workflow variables, the iteration's data row
      const scope = /^(env|variables|data)\.(.*)$/s.exec(varPath)
      if (scope) {
        const value = this.readScopedValue(scope[1]!, scope[2]!)
        return value !== undefined && value !== null ? placeholderText(value) : match
      }

      if (isPrevReference(varPath)) return this.resolvePrevPlaceholder(varPath, match)

      // Direct node ID access
      const { nodeId, path } = splitNodePath(varPath)
      const nodeResult = this.results.get(nodeId)
      return nodeResult ? this.readResult(nodeId, nodeResult, path, match) : match
    }

    return options.json ? substituteJsonTemplate(text, resolve) : text.replace(PLACEHOLDER_RE, resolve)
  }

  /** A `name(args)` placeholder's value; undefined when `varPath` is no call to a known function. */
  private callPlaceholderFunction(varPath: string): string | undefined {
    const funcMatch = varPath.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\((.*)\)$/)
    if (!funcMatch) return undefined
    const func = this.deps.functions.getFunction(funcMatch[1]!)
    if (!func) return undefined
    // A function that rejects its arguments fails the node with its own
    // message rather than sending the placeholder text verbatim.
    const params = funcMatch[2]!.trim()
    const paramList = params
      ? params.split(",").map((p) => p.trim().replace(/^["']|["']$/g, ""))
      : []
    return String(func(...paramList))
  }

  /**
   * The result and path a `{{prev.…}}` placeholder addresses: the last result
   * (a rerun entry's own predecessor), or `{{prev[i].…}}` the i-th of the
   * merged branches, else of all results. Shared by the text resolver and the
   * raw-value resolver so both read the same entry.
   */
  private prevEntry(varPath: string): { readonly nodeId: string; readonly result: NodeResult; readonly path: string } | undefined {
    const indexMatch = varPath.match(/^prev\[(\d+)\]\.(.+)$/)
    if (indexMatch) {
      const branchIndex = Number.parseInt(indexMatch[1]!, 10)
      const entries = this.currentBranchContext.length > 0 ? this.currentBranchContext : [...this.results.entries()]
      const entry = branchIndex >= 0 ? entries[branchIndex] : undefined
      return entry ? { nodeId: entry[0], result: entry[1], path: indexMatch[2]! } : undefined
    }
    const path = varPath.slice(5)
    if (path === "") return undefined
    const entryPrev = this.entryPrev.getStore()
    const last = entryPrev === undefined ? [...this.results.entries()].pop() : entryPrev
    return last ? { nodeId: last[0], result: last[1], path } : undefined
  }

  /** `{{prev.…}}` as text, refusing a value the source run masked. */
  private resolvePrevPlaceholder(varPath: string, match: string): string {
    const entry = this.prevEntry(varPath)
    return entry ? this.readResult(entry.nodeId, entry.result, entry.path, match) : match
  }

  /**
   * Refuse a value read from a node whose result was seeded from a rerun's
   * source run when that stored copy cannot stand in for the live one: a
   * response too large to store whole, or text the masker wrote. Shared by the
   * text reader and the raw-value reader.
   */
  private refuseUnreadableSeed(nodeId: string, result: NodeResult, expression: string, masked: boolean): void {
    if (!this.seededNodeIds.has(nodeId)) return
    if (result.response?.truncated === true) {
      throw new Error(`${RERUN_REFUSED} ${expression} reads node ${nodeId}'s response, which was too large to store whole in the source run`)
    }
    if (masked) {
      throw new Error(`${RERUN_REFUSED} ${expression} was masked in the source run. Rerun from node ${nodeId}, or run the whole workflow.`)
    }
  }

  /**
   * A path into a node's result. A result seeded from a rerun's source run is
   * the stored copy, so a value that was masked or cut short there is refused
   * rather than sent as `<SECRET>` or as half a body.
   */
  private readResult(nodeId: string, result: NodeResult, path: string, match: string): string {
    const value = readDotPath(result, path)
    const text = value !== undefined && value !== null ? placeholderText(value) : match
    this.refuseUnreadableSeed(nodeId, result, match, text.includes(SECRET_PLACEHOLDER))
    return text
  }

  // -------------------- Extraction --------------------

  private extractVariables(
    producerNodeId: string,
    extractors: Record<string, string>,
    response: NodeResult,
  ): ExtractorOutcome[] {
    const outcomes: ExtractorOutcome[] = []
    for (const [varName, varPath] of Object.entries(extractors)) {
      try {
        const resolution = this.resolveExtractorValue(response, varPath)
        const value = resolution.value
        const matched = resolution.failureReason === null
        if (matched) {
          this.workflowVariables[varName] = value
        }
        outcomes.push({
          producerNodeId,
          variableName: varName,
          path: varPath,
          matched,
          observedType: jsonValueType(value),
          failureReason: resolution.failureReason,
          ...(matched ? {} : { keptEarlierValue: Object.hasOwn(this.workflowVariables, varName) }),
        })
      } catch {
        outcomes.push({
          producerNodeId,
          variableName: varName,
          path: varPath,
          matched: false,
          observedType: null,
          failureReason: "path-missing",
          keptEarlierValue: Object.hasOwn(this.workflowVariables, varName),
        })
      }
    }
    return outcomes
  }

  private resolveExtractorValue(obj: unknown, path: string): ExtractorResolution {
    return resolveExtractorPath(obj, path)
  }

  /** Resolves a query path (JSONPath or XPath) against `data`, reading `undefined` when it fails. */
  private resolveQueryPathValue(data: unknown, path: string): unknown {
    const resolution = resolveExtractorPath(data, path)
    return resolution.failureReason === null ? resolution.value : undefined
  }

  /** `path` read from `obj`; an empty path or a missing object reads undefined. */
  private getNestedValue(obj: unknown, path: string): unknown {
    return !obj || !path ? undefined : readDotPath(obj, path)
  }

  // -------------------- Key-value field normalization --------------------

  private normalizeKeyValueField(
    pairs:
      | ReadonlyArray<{
          readonly key: string
          readonly value: string
          readonly active?: boolean
        }>
      | undefined,
  ): Record<string, string> {
    const result: Record<string, string> = {}
    if (!pairs) return result
    for (const entry of pairs) {
      if (entry === null || typeof entry !== "object") continue
      if (entry.active === false) continue
      const key = entry.key
      if (key === undefined || key === null || key === "") continue
      result[String(key)] = this.substituteVariables(String(entry.value ?? ""))
    }
    return result
  }

  // -------------------- HTTP auth / body construction --------------------

  /** What a Digest challenge is answered with; `undefined` for every other auth type. */
  private digestLogin(auth: HttpAuthConfig | undefined): { readonly username: string; readonly password: string } | undefined {
    if (auth?.type !== "digest") return undefined
    return {
      username: this.substituteVariables(auth.digest?.username ?? ""),
      password: this.authSecret("Digest auth", "password", auth.digest?.password, true)!,
    }
  }

  /**
   * `applyAuthConfig`, and what stays with the origin when a redirect leaves
   * it: what the auth config added, under whatever name, and any value that
   * holds a secret of the run, typed by hand or set by a script.
   */
  private async applyAuthForOrigin(
    auth: HttpAuthConfig | undefined,
    request: {
      readonly headers: Record<string, string>
      readonly queryParams: Record<string, string>
      /** Filled with what authentication added: run history hides it too. */
      readonly authHeaders: Record<string, string>
      readonly authQuery: Record<string, string>
    },
    context: AuthRequestContext,
    withheld: WithheldLog,
  ): Promise<OriginBound> {
    const { headers, queryParams, authHeaders, authQuery } = request
    await this.applyAuthConfig(auth, authHeaders, authQuery, context)
    Object.assign(headers, authHeaders)
    Object.assign(queryParams, authQuery)
    const names = new Set(Object.keys(authHeaders).map((name) => name.toLowerCase()))
    const holdsSecret = (value: string): boolean => this.masker(value) !== value
    return {
      isCredentialHeader: (name, value) => names.has(name) || (!NEGOTIATION_HEADER.test(name) && holdsSecret(value)),
      isCredentialParam: (name, value) => authQuery[name] === value || holdsSecret(value),
      onWithheld: withheld.record,
    }
  }

  /**
   * Apply the panel's auth config as an Authorization header or an apiKey
   * header/query entry. OAuth 2.0 fetches its token first; its failures are
   * thrown as `OAuthError` for the caller to report on the node.
   */
  private async applyAuthConfig(
    auth: HttpAuthConfig | undefined,
    headers: Record<string, string>,
    queryParams: Record<string, string>,
    context: AuthRequestContext,
  ): Promise<void> {
    if (!auth || !auth.type || auth.type === "none") return
    if (auth.type === "oauth2") {
      if (!auth.oauth2) throw new OAuthError("OAuth 2.0: the node has no OAuth 2.0 settings")
      headers["Authorization"] = `Bearer ${await this.oauthToken(auth.oauth2, context)}`
      return
    }
    if (auth.type === "jwt") {
      this.applyJwtAuth(auth.jwt, headers)
    } else if (auth.type === "bearer" && auth.bearer?.token) {
      headers["Authorization"] = `Bearer ${this.substituteVariables(auth.bearer.token)}`
    } else if (auth.type === "basic" && auth.basic) {
      const username = this.substituteVariables(auth.basic.username ?? "")
      const password = this.substituteVariables(auth.basic.password ?? "")
      headers["Authorization"] = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
    } else if (auth.type === "apiKey") {
      this.applyApiKeyAuth(auth.apiKey, headers, queryParams)
    }
  }

  private applyApiKeyAuth(
    apiKey: HttpAuthConfig["apiKey"],
    headers: Record<string, string>,
    queryParams: Record<string, string>,
  ): void {
    if (!apiKey?.key) return
    const key = this.substituteVariables(apiKey.key)
    const value = this.substituteVariables(apiKey.value ?? "")
    if (apiKey.addTo === "query") {
      queryParams[key] = value
    } else {
      headers[key] = value
    }
  }

  private applyJwtAuth(jwt: JwtAuthConfig | undefined, headers: Record<string, string>): void {
    const token = this.signedJwt(jwt)
    // A fresh token per request, and as good as a password until it expires.
    this.maskValue(token)
    const prefix = jwt?.prefix ?? "Bearer"
    headers[jwt?.headerName?.trim() || "Authorization"] = prefix ? `${prefix} ${token}` : token
  }

  private async oauthToken(oauth2: OAuth2AuthConfig, context: AuthRequestContext): Promise<string> {
    // The client secret and the token are the only places secrets may go, and
    // only as whole `{{secrets.NAME}}` references (the schema enforces it).
    const clientSecretName = secretNameOf(oauth2.clientSecret)
    const clientSecret = clientSecretName === undefined ? undefined : this.deps.secrets?.[clientSecretName]
    if (clientSecretName !== undefined && clientSecret === undefined) {
      throw new OAuthError(`OAuth 2.0: secret ${clientSecretName} is not set`)
    }
    const tokenSecretName = secretNameOf(oauth2.tokenSecret)
    const storedToken = tokenSecretName === undefined ? undefined : this.deps.secrets?.[tokenSecretName]
    const fill = (text: string | undefined): string | undefined =>
      text ? this.substituteVariables(text, { allowSecrets: false }) : undefined
    return oauthAccessToken(
      {
        grantType: oauth2.grantType,
        tokenUrl: fill(oauth2.tokenUrl) ?? "",
        clientId: fill(oauth2.clientId) ?? "",
        clientAuth: oauth2.clientAuth ?? "basic",
        ...(clientSecret === undefined ? {} : { clientSecret }),
        ...(oauth2.scope ? { scope: fill(oauth2.scope)! } : {}),
        ...(oauth2.audience ? { audience: fill(oauth2.audience)! } : {}),
        ...(tokenSecretName === undefined ? {} : { tokenSecretName }),
        ...(storedToken === undefined ? {} : { storedToken }),
      },
      {
        http: this.deps.http,
        cache: this.oauthTokens,
        now: this.deps.clock.now().getTime(),
        ...(context.signal ? { signal: context.signal } : {}),
        timeoutMs: context.timeoutMs,
        rejectUnauthorized: context.sslVerify,
        mask: (value) => this.maskValue(value),
        ...(this.deps.saveSecret ? { save: this.deps.saveSecret } : {}),
      },
      context.forceRefresh,
    )
  }

  /**
   * The value of a `{{secrets.NAME}}` auth field; `scheme` names the auth in
   * the error. Absent and optional: undefined.
   */
  private authSecret(scheme: string, label: string, reference: string | undefined, required: boolean): string | undefined {
    const name = secretNameOf(reference)
    if (name === undefined) {
      if (required) throw new AuthError(`${scheme}: no ${label} secret is set on the node`)
      return undefined
    }
    const value = this.deps.secrets?.[name]
    if (value === undefined) throw new AuthError(`${scheme}: secret ${name} is not set`)
    return value
  }

  /** The JWT for one request: the payload and header filled as JSON templates, `iat` and `exp` added when absent. */
  private signedJwt(jwt: JwtAuthConfig | undefined): string {
    const key = this.authSecret("JWT", "signing key", jwt?.secret, true)!
    const object = (label: string, text: string | undefined): Record<string, unknown> => {
      if (!text?.trim()) return {}
      let value: unknown
      try {
        value = JSON.parse(this.substituteVariables(text, { json: true }))
      } catch {
        throw new AuthError(`JWT: the ${label} is not valid JSON`)
      }
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AuthError(`JWT: the ${label} must be a JSON object`)
      return value as Record<string, unknown>
    }
    const claims = object("payload", jwt?.payload)
    const iat = typeof claims["iat"] === "number" ? claims["iat"] : Math.floor(this.deps.clock.now().getTime() / 1000)
    const payload = {
      ...claims,
      iat,
      ...(jwt?.expiresInSeconds !== undefined && claims["exp"] === undefined ? { exp: iat + jwt.expiresInSeconds } : {}),
    }
    return signJwt(jwt?.algorithm ?? "HS256", key, object("header", jwt?.header), payload)
  }

  /** Sign the request as it will be sent. A form-data body is encoded first, since the signature covers its bytes. */
  private async signAwsRequest(
    config: AwsSigV4AuthConfig | undefined,
    method: string,
    url: string,
    headers: Record<string, string>,
    body: string | Buffer | UndiciFormData | undefined,
  ): Promise<{ url: string; headers: Record<string, string>; body: string | Buffer | undefined }> {
    const scheme = "AWS Signature V4"
    const fill = (text: string | undefined): string => this.substituteVariables(text ?? "", { allowSecrets: false }).trim()
    const accessKeyId = this.substituteVariables(config?.accessKeyId ?? "").trim()
    const region = fill(config?.region)
    const service = fill(config?.service)
    if (!accessKeyId || !region || !service) throw new AuthError(`${scheme}: the access key ID, region and service are required`)
    const secretAccessKey = this.authSecret(scheme, "secret access key", config?.secretAccessKey, true)!
    const sessionToken = this.authSecret(scheme, "session token", config?.sessionToken, false)
    let bytes: string | Buffer | undefined
    const sent = { ...headers }
    if (body instanceof UndiciFormData) {
      const encoded = new UndiciResponse(body)
      bytes = Buffer.from(await encoded.arrayBuffer())
      for (const name of Object.keys(sent)) if (name.toLowerCase() === "content-type") delete sent[name]
      sent["Content-Type"] = encoded.headers.get("content-type") ?? ""
    } else {
      bytes = body
    }
    const signed = signAwsSigV4(
      { method, url, headers: sent, body: method.toUpperCase() === "GET" ? undefined : bytes, region, service, now: this.deps.clock.now() },
      { accessKeyId, secretAccessKey, ...(sessionToken === undefined ? {} : { sessionToken }) },
    )
    return { url: signed.url, headers: signed.headers, body: bytes }
  }

  /** Build the fetch body per `bodyType`, mutating `headers` with a Content-Type when one is implied. */
  private async buildHttpRequestBody(
    bodyType: string | undefined,
    body: string | Record<string, unknown> | undefined,
    headers: Record<string, string>,
    formDataEntries: readonly FormDataEntryLike[] | undefined,
    urlEncodedEntries: ReadonlyArray<{ readonly key: string; readonly value: string; readonly active?: boolean }> | undefined,
    fileUploads: readonly FileUploadLike[] | undefined,
  ): Promise<string | Buffer | UndiciFormData | undefined> {
    switch (bodyType) {
      case "none":
        return undefined

      case "form-data": {
        const form = new UndiciFormData()
        for (const entry of formDataEntries ?? []) {
          if (entry.active === false || !entry.key) continue
          if (entry.type === "file") {
            // ponytail: form-data file rows store a local file path in `value`
            // (see FormDataRows "file ref" placeholder) — read it directly.
            const buffer = await this.readFileUploadContent({ type: "path", value: entry.value })
            const fileName = entry.value.split(/[\\/]/).pop() || entry.key
            form.append(entry.key, new Blob([new Uint8Array(buffer)]), fileName)
          } else {
            form.append(entry.key, this.substituteVariables(entry.value ?? ""))
          }
        }
        return form
      }

      case "x-www-form-urlencoded": {
        const params = new URLSearchParams()
        for (const entry of urlEncodedEntries ?? []) {
          if (entry.active === false || !entry.key) continue
          params.append(entry.key, this.substituteVariables(entry.value ?? ""))
        }
        if (!headers["Content-Type"] && !headers["content-type"]) {
          headers["Content-Type"] = "application/x-www-form-urlencoded"
        }
        return params.toString()
      }

      case "binary": {
        const upload = fileUploads?.[0]
        if (!upload) return undefined
        const buffer = await this.readFileUploadContent(upload)
        if (!headers["Content-Type"] && !headers["content-type"] && upload.mimeType) {
          headers["Content-Type"] = upload.mimeType
        }
        return buffer
      }

      case "raw":
        return typeof body === "string"
          ? this.substituteVariables(body, { json: hasJsonContentType(headers) })
          : undefined

      case "json":
      default: {
        // Back-compat default for nodes saved before `bodyType` existed.
        if (body === undefined || body === null) return undefined
        // With no Content-Type the body is sent as application/json (below).
        const typed = Object.keys(headers).some((name) => name.toLowerCase() === "content-type")
        // An untyped string body (cURL and HAR imports) may be XML or a form:
        // escape for JSON only when it will be sent as JSON, as `raw` does.
        const isJson = bodyType === "json" || typeof body !== "string" || !typed || hasJsonContentType(headers)
        const json = this.substituteVariables(typeof body === "string" ? body : JSON.stringify(body), { json: isJson })
        // An empty field is no body at all, and claims no type.
        if (json.trim() !== "" && !typed) {
          headers["Content-Type"] = "application/json"
        }
        return json
      }
    }
  }

  /**
   * A GraphQL request per GraphQL over HTTP: a GET carries `query`,
   * `variables` (JSON) and `operationName` as query parameters; any other
   * method POSTs them as a JSON object. The variables are a JSON template, so
   * a placeholder inside a string is escaped and one standing alone can be a
   * number or an object.
   */
  private buildGraphqlRequest(
    graphql: GraphqlBody | undefined,
    method: string,
    headers: Record<string, string>,
    queryParams: Record<string, string>,
  ): string | undefined {
    const query = this.substituteVariables(graphql?.query ?? "")
    const variablesText = this.substituteVariables(graphql?.variables ?? "", { json: true })
    let variables: unknown
    if (variablesText.trim() !== "") {
      try {
        variables = JSON.parse(variablesText)
      } catch {
        throw new Error("GraphQL variables are not valid JSON")
      }
      if (typeof variables !== "object" || variables === null || Array.isArray(variables)) {
        throw new Error("GraphQL variables must be a JSON object")
      }
    }
    const operationName = graphql?.operationName?.trim() ? this.substituteVariables(graphql.operationName.trim()) : undefined
    if (method.toUpperCase() === "GET") {
      queryParams["query"] = query
      if (variables !== undefined) queryParams["variables"] = JSON.stringify(variables)
      if (operationName !== undefined) queryParams["operationName"] = operationName
      return undefined
    }
    if (!Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/json"
    }
    return JSON.stringify({ query, ...(variables === undefined ? {} : { variables }), ...(operationName === undefined ? {} : { operationName }) })
  }

  /**
   * A SOAP request: the envelope as XML, with the Content-Type the version
   * prescribes. SOAP 1.1 sends `text/xml` plus a `SOAPAction` header; SOAP 1.2
   * sends `application/soap+xml` with the action in the Content-Type parameter.
   * An explicit Content-Type or SOAPAction header on the node wins.
   */
  private buildSoapRequest(soap: SoapBody | undefined, headers: Record<string, string>): string {
    const envelope = this.substituteVariables(soap?.envelope ?? "").trim()
    if (envelope === "") throw new Error("SOAP envelope is required")
    const version = soap?.version ?? "1.1"
    const action = this.substituteVariables(soap?.action ?? "").trim()
    const hasHeader = (name: string): boolean => Object.keys(headers).some((key) => key.toLowerCase() === name)
    if (!hasHeader("content-type")) {
      headers["Content-Type"] = version === "1.2"
        ? `application/soap+xml; charset=utf-8${action === "" ? "" : `; action="${action.replace(/"/g, "")}"`}`
        : "text/xml; charset=utf-8"
    }
    if (version === "1.1" && !hasHeader("soapaction") && action !== "") {
      headers["SOAPAction"] = `"${action.replace(/"/g, "")}"`
    }
    return envelope
  }

  /**
   * A JSON-RPC 2.0 request, POSTed as application/json: `{jsonrpc:"2.0",
   * method, params?, id?}`. The params are a JSON template (object or array)
   * substituted JSON-aware, the same as a JSON body. A notification omits the
   * `id`; every other request carries an id that increases per request within
   * the run.
   */
  private buildJsonrpcRequest(jsonrpc: JsonrpcBody | undefined, headers: Record<string, string>): string {
    const method = this.substituteVariables(jsonrpc?.method ?? "")
    if (method.trim() === "") {
      throw new Error("JSON-RPC method is required")
    }
    const paramsText = this.substituteVariables(jsonrpc?.params ?? "", { json: true })
    let params: unknown
    if (paramsText.trim() !== "") {
      try {
        params = JSON.parse(paramsText)
      } catch {
        throw new Error("JSON-RPC params are not valid JSON")
      }
      if (params === null || typeof params !== "object") {
        throw new Error("JSON-RPC params must be a JSON object or array")
      }
    }
    const id = jsonrpc?.notification === true ? undefined : ++this.rpcId
    if (!Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/json"
    }
    return JSON.stringify({
      jsonrpc: "2.0",
      method,
      ...(params === undefined ? {} : { params }),
      ...(id === undefined ? {} : { id }),
    })
  }

  /** Resolve a file upload's bytes per its `type` — base64-decoded, read from disk, or a resolved variable. */
  private async readFileUploadContent(upload: { readonly type: string; readonly value: string }): Promise<Buffer> {
    switch (upload.type) {
      case "base64":
        return Buffer.from(upload.value, "base64")
      case "path":
        // The workflow may be somebody else's, so whether it gets the file is not decided here.
        if (this.deps.readFile === undefined) throw new Error("this run may not read files on this computer")
        return this.deps.readFile(upload.value)
      case "variable":
      default:
        return Buffer.from(this.substituteVariables(upload.value ?? ""), "utf-8")
    }
  }

  // -------------------- Status tracking --------------------

  private updateNodeStatus(nodeId: string, status: RunnerNodeStatus, result?: NodeResult): void {
    const error = typeof result?.error === "string" ? result.error : undefined
    const message = typeof result?.message === "string" ? result.message : undefined
    const statusCode = typeof result?.statusCode === "number" ? result.statusCode : undefined

    this.nodeStatuses.set(nodeId, status)
    if (this.deps.emitProgress) {
      this.deps.emitProgress({
        kind: "node.status",
        runId: this.activeRunId,
        nodeId,
        status,
        ...(status === "failed" && error ? { error } : {}),
        ...(status === "failed" && message ? { message } : {}),
        ...(status === "failed" && statusCode !== undefined ? { statusCode } : {}),
      })
      if (result !== undefined) {
        this.deps.emitProgress({
          kind: "node.result",
          runId: this.activeRunId,
          nodeId,
          result: buildRunResult(nodeId, status, result),
        })
      }
    }
  }

  // -------------------- Output building --------------------

  private buildOutput(
    caseName: string | undefined,
    startedAt: string,
    seed: string | undefined,
    status: "passed" | "failed",
  ): ExecutorOutput {
    const result: ExecutorOutput = {
      status: this.cancelSignal?.aborted ? "cancelled" : status,
      startedAt,
      nodeStatuses: Object.fromEntries(this.nodeStatuses),
      extractedVariables: { ...this.workflowVariables },
      outputs: this.buildOutputs(),
      results: this.buildRunResults(),
      failedNodes: [...this.failedNodes],
      failureMessage: this.firstErrorMessage,
    }
    if (caseName !== undefined && seed !== undefined) {
      return { ...result, caseName, seed }
    }
    if (caseName !== undefined) {
      return { ...result, caseName }
    }
    if (seed !== undefined) {
      return { ...result, seed }
    }
    return result
  }

  private buildRunResults(): RunResult[] {
    const results: RunResult[] = []
    for (const [nodeId, result] of this.results.entries()) {
      if (this.seededNodeIds.has(nodeId)) continue
      const status = this.nodeStatuses.get(nodeId) ?? (result.status === "success" ? "passed" : "failed")
      results.push(buildRunResult(nodeId, status, result))
    }
    return results
  }

  private buildOutputs(): Record<string, unknown> {
    const outputs: Record<string, unknown> = {}
    for (const [nodeId, result] of this.results.entries()) {
      if (this.seededNodeIds.has(nodeId)) continue
      if (isResponseNodeType(result.type)) {
        outputs[nodeId] = { status: result.statusCode, body: result.body }
      } else if (result.type === "assertion") {
        outputs[nodeId] = { passed: result.assertionOutcome === "pass", message: result.message }
      } else if (result.type === "merge") {
        const branchResults = this.branchResults.get(nodeId)
        if (branchResults) {
          outputs[nodeId] = { branches: branchResults.map(([id]) => id), status: "joined" }
        }
      }
    }
    return outputs
  }
}

/** A node result rebuilt from its stored copy, for a rerun to read as it read the original. */
function seededNodeResult(stored: RunResult, type: WorkflowNode["type"]): NodeResult {
  const response = isJsonRecord(stored.response) ? stored.response : {}
  const request = isJsonRecord(stored.request) ? stored.request : {}
  const passed = stored.status === "passed"
  const statusCode = typeof response["statusCode"] === "number" ? response["statusCode"] : undefined
  return {
    status: passed ? "success" : "error",
    type,
    duration: stored.duration,
    ...(statusCode !== undefined
      ? {
          statusCode,
          headers: (isJsonRecord(response["headers"]) ? response["headers"] : {}) as Record<string, string>,
          body: response["body"],
          response: response as unknown as NonNullable<NodeResult["response"]>,
        }
      : {}),
    ...(typeof request["method"] === "string" ? { method: request["method"] } : {}),
    ...(typeof request["url"] === "string" ? { url: request["url"] } : {}),
    ...(typeof stored.error === "string" ? { error: stored.error } : {}),
    ...(type === "assertion"
      ? { assertionOutcome: passed ? "pass" as const : "fail" as const, assertionEvaluations: stored.assertions ?? [] }
      : {}),
  }
}

function isJsonRecord(value: JsonValue | null | undefined): value is { readonly [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function toJsonValue(value: unknown): JsonValue {
  if (value === undefined) return null
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

/** RunResult.request: only the fields that are actually present on the node result. */
function buildRunResultRequest(result: NodeResult): JsonValue {
  const url = result["url"]
  return toJsonValue({
    ...(typeof result["method"] === "string" ? { method: result["method"] } : {}),
    ...(typeof url === "string" ? { url: storedAddress(url, result[AUTH_QUERY] ?? []) } : {}),
    ...result[SENT],
  })
}

/** RunResult.response: the raw response if captured, else a synthesized one from the loose statusCode/headers/body fields. */
function buildRunResultResponse(result: NodeResult): JsonValue {
  return toJsonValue(result.response ?? {
    ...(result.statusCode !== undefined ? { statusCode: result.statusCode } : {}),
    ...(result.headers !== undefined ? { headers: result.headers } : {}),
    ...(result.body !== undefined ? { body: result.body } : {}),
  })
}

/** What a call's summary says of the warnings in the runs it made: a count and the name, never their content. */
function subWorkflowWarnings(workflowName: string, results: readonly RunResult[]): { readonly warningCount?: number; readonly workflowName?: string } {
  let warningCount = 0
  for (const result of results) {
    const warned = extractorMisses(result.extractorOutcomes).length > 0 || result.assertions?.some((rule) => rule.outcome === "fail")
    warningCount += (result.status === "passed" && warned ? 1 : 0) + (result.subWorkflow?.warningCount ?? 0)
  }
  return warningCount > 0 ? { warningCount, workflowName } : {}
}

type RunResultDiagnostics = Partial<
  Pick<RunResult, "secretRefs" | "unresolvedPlaceholders" | "sentCookies" | "redirectWarning" | "extractorOutcomes" | "subWorkflow" | "scripts">
>

function copySubWorkflow(sub: NonNullable<NodeResult["subWorkflow"]>): NonNullable<RunResult["subWorkflow"]> {
  const { forEach, ...rest } = sub
  return {
    ...rest,
    outputVariableNames: [...sub.outputVariableNames],
    ...(forEach ? { forEach: { ...forEach, iterations: forEach.iterations.map((iteration) => ({ ...iteration })) } } : {}),
  }
}

function buildRunResultDiagnostics(result: NodeResult): RunResultDiagnostics {
  return {
    ...(result.secretRefs && result.secretRefs.length > 0 ? { secretRefs: [...result.secretRefs] } : {}),
    ...(result.unresolvedPlaceholders && result.unresolvedPlaceholders.length > 0
      ? { unresolvedPlaceholders: [...result.unresolvedPlaceholders] }
      : {}),
    // Kept when empty: "none were sent" is a finding, unlike an absent field.
    ...(result.sentCookies ? { sentCookies: result.sentCookies.map((cookie) => ({ ...cookie })) } : {}),
    ...(result.redirectWarning ? { redirectWarning: result.redirectWarning } : {}),
    ...(result.extractorOutcomes ? { extractorOutcomes: [...result.extractorOutcomes] } : {}),
    ...(result.scripts
      ? { scripts: result.scripts.map((script) => ({ ...script, logs: [...script.logs], tests: script.tests.map((test) => ({ ...test })) })) }
      : {}),
    ...(result.subWorkflow ? { subWorkflow: copySubWorkflow(result.subWorkflow) } : {}),
  }
}

function buildRunResult(nodeId: string, status: RunResult["status"], result: NodeResult): RunResult {
  return {
    nodeId,
    status,
    duration: Math.max(0, Math.round(typeof result.duration === "number" ? result.duration : 0)),
    ...(typeof result.startedAt === "string" ? { startedAt: result.startedAt } : {}),
    ...(typeof result.completedAt === "string" ? { completedAt: result.completedAt } : {}),
    // Echoed back so a matched negative test (e.g. a green 409) is legible in the run snapshot.
    ...(result.expectedStatus !== undefined
      ? { expectedStatus: (Array.isArray(result.expectedStatus) ? [...result.expectedStatus] : result.expectedStatus) as number | number[] }
      : {}),
    ...buildRunResultDiagnostics(result),
    ...(result.attempts ? { attempts: result.attempts.map((attempt) => ({ ...attempt })) } : {}),
    ...(result.browser ? { browser: { ...result.browser } } : {}),
    request: buildRunResultRequest(result),
    response: buildRunResultResponse(result),
    error: typeof result.error === "string" ? result.error : null,
    // An http-request node has them only when it checked `responseSchemas`.
    assertions: result.type === "assertion" || result.assertionEvaluations ? [...(result.assertionEvaluations ?? [])] : null,
  }
}

/** The `responseSchemas` key that applies to `status`: exact ("201"), then its class ("2XX"), then "default". */
export function responseSchemaKey(schemas: Readonly<Record<string, unknown>>, status: number): string | undefined {
  return [String(status), `${Math.floor(status / 100)}XX`, "default"].find((key) => schemas[key] !== undefined)
}

/**
 * The contract mode an HTTP node runs under: the run override (`--contract`)
 * wins, then the node's own `contract`, then `fail` when it carries OpenAPI
 * metadata and `off` otherwise.
 */
export function effectiveContract(config: Readonly<Record<string, unknown>> | undefined, override: ContractMode | undefined): ContractMode {
  if (override !== undefined) return override
  const configured = config?.["contract"]
  if (configured === "off" || configured === "warn" || configured === "fail") return configured
  return config?.["openapiMeta"] !== undefined ? "fail" : "off"
}

/**
 * Whether a placeholder path is a `{{prev…}}` reference: `prev` itself,
 * `prev.…` or `prev[i]…`. A node id that merely begins with "prev" (`preview`,
 * `prev_node`) is a direct node reference, not the previous result.
 */
function isPrevReference(varPath: string): boolean {
  return /^prev(?:$|[.[])/.test(varPath)
}

function toAssertionSource(value: string | undefined): AssertionSource {
  switch (value) {
    case "variables":
    case "status":
    case "cookies":
    case "headers":
      return value
    case "prev":
    default:
      return "prev"
  }
}

function toAssertionOperator(value: string): AssertionOperator {
  switch (value) {
    case "notEquals":
    case "contains":
    case "notContains":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "count":
    case "exists":
    case "notExists":
    case "matches":
    case "notMatches":
    case "type":
    case "matchesSchema":
    case "matchesSnapshot":
      return value
    case "equals":
    default:
      return "equals"
  }
}

/** The "type" operator: JSON's types, plus integer. A missing value has none. */
function valueHasType(actual: unknown, expected: unknown): boolean {
  if (!(ASSERTION_VALUE_TYPES as readonly unknown[]).includes(expected)) {
    throw new Error(`Unknown type ${JSON.stringify(expected)}; use one of ${ASSERTION_VALUE_TYPES.join(", ")}`)
  }
  if (actual === undefined) return false
  if (expected === "integer") return Number.isInteger(actual)
  return jsonValueType(actual) === expected
}

/**
 * The type a rule expects. A "type" rule names the type it asserts as its
 * expected value — a string, so `jsonValueType` would always record "string"
 * and the failure could never say what was wanted; it is recorded as the name
 * itself (including "integer", which no JSON value has). Every other operator
 * expects a value, and its own JSON type is what a failure compares.
 */
function expectedAssertionType(operator: AssertionOperator, expected: unknown): AssertionEvaluation["expectedType"] {
  if (operator === "type" && (ASSERTION_VALUE_TYPES as readonly unknown[]).includes(expected)) {
    return expected as AssertionEvaluation["expectedType"]
  }
  return jsonValueType(expected)
}

function jsonValueType(value: unknown): JsonValueType | null {
  if (value === undefined) return null
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  switch (typeof value) {
    case "object": return "object"
    case "boolean": return "boolean"
    case "number": return "number"
    case "string": return "string"
    default: return null
  }
}

/**
 * Why a script fails its node: the error that stopped it, or its failed
 * `aw.test`s. The prefix is what the scheduler's error classing lets through.
 */
function scriptFailure(outcome: ScriptOutcome): string | undefined {
  const label = outcome.phase === "preRequest" ? "Pre-request script" : "Post-response script"
  if (outcome.error !== undefined) return `${label} failed: ${outcome.error}`
  const failed = outcome.tests.filter((test) => !test.passed).length
  return failed > 0 ? `${label}: ${failed} of ${outcome.tests.length} tests failed` : undefined
}

/** Collect every {{secrets.NAME}} (and script `aw.secrets.get("NAME")`) referenced by a node's config (names only). */
function collectSecretRefs(config: Record<string, unknown> | undefined): readonly string[] {
  if (!config) return []
  const names = new Set<string>()
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      for (const name of extractSecretRefsFromString(value)) names.add(name)
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item)
    } else if (value !== null && typeof value === "object") {
      for (const item of Object.values(value as Record<string, unknown>)) visit(item)
    }
  }
  visit(config)
  return [...names]
}

/**
 * Reference-shaped placeholders (`{{env.*}}`, `{{variables.*}}`, `{{data.*}}`,
 * `{{prev...}}`, `{{secrets.*}}`) still present in a built HTTP request. `substituteVariables`
 * leaves an unresolved placeholder verbatim, so the assembled URL/headers/query
 * values tell us which references never resolved. Names only (never values).
 */
const UNRESOLVED_REF_RE = /\{\{\s*(env\.|variables\.|data\.|prev\b|secrets\.)([^}]*)\}\}/g

function collectUnresolvedPlaceholders(values: readonly string[]): string[] {
  const found = new Set<string>()
  for (const value of values) {
    for (const match of value.matchAll(UNRESOLVED_REF_RE)) {
      const prefix = match[1]!
      // `env./variables./data./secrets.` swallow their dot into the prefix, so `rest` never
      // starts with one — but `prev` (bare word-boundary, no dot) needs its `.` kept as
      // the join separator. Trimming (not stripping a leading dot) also drops the
      // trailing whitespace `{{ env.EMAIL }}` leaves in `rest` before the closing `}}`.
      const rest = (match[2] ?? "").trim()
      found.add(rest.length > 0 ? `${prefix}${rest}` : prefix)
    }
  }
  return [...found]
}
