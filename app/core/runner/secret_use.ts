import { readDotPath } from "@shared/extractors/extractorPath"
import { PLACEHOLDER_REFERENCE_RE } from "@shared/analysis/variable_references"
import type { JsonValue } from "@shared/types/JsonValue"
import type { ResolvedSecretInfo } from "@shared/types/ResolvedSecretInfo"
import type { EnvironmentRepository } from "../repositories/EnvironmentRepository"
import { NotFoundError } from "../ipc/errors"
import { extractSecretRefsFromString } from "../services/secret_utils"
import type { WorkflowGraph } from "./executor"
import { reachableWorkflows, type ReachableWorkflow, type ReachableWorkflows, type WorkflowReader } from "./reachable_workflows"

/** What a run of one workflow would send that is secret, and where: what a person is asked about, and allows. */
export interface SecretUse {
  /** Secret names that resolve to a value. */
  readonly secretNames: readonly string[]
  /** Where the run's requests go (`requestDestinations`). */
  readonly destinations: readonly string[]
  /** The run includes http-request scripts, which can read secrets and rewrite a request. */
  readonly runsScripts: boolean
}

/** What a run nobody watches may send: exactly this, or no secret at all. */
export type SecretConsent = SecretUse | "none"

export interface SecretUseSources {
  readonly workflows: WorkflowReader
  readonly environments?: Pick<EnvironmentRepository, "getById" | "resolveEffectiveVariables">
  /** Opens a secret down the environment > workspace chain. Absent: a run has none. */
  readonly resolveSecret?: (
    name: string,
    chain: { environmentId?: string; workspaceId?: string },
  ) => Promise<{ plaintext: string | null; scopeType: "environment" | "workspace" | null }>
}

interface SecretUseRun {
  readonly workflow: ReachableWorkflow
  readonly workflowId: string
  readonly workspaceId: string
  readonly environmentId: string | null
  /** The variables the run was given; they win over the workflow's own. */
  readonly variables?: Readonly<Record<string, unknown>> | undefined
  readonly data?: Readonly<Record<string, JsonValue>> | undefined
}

/**
 * Everything a run reads to decide about its secrets, and the decision's three
 * facts. The run's own gate and a schedule's preview both come from here, so
 * what a person allows is what is later compared.
 */
export async function readSecretUse(
  sources: SecretUseSources,
  run: SecretUseRun,
): Promise<{
  readonly reachable: ReachableWorkflows
  readonly variables: Record<string, unknown>
  readonly environmentVariables: Record<string, unknown> | undefined
  readonly secrets: Record<string, string> | undefined
  readonly resolvedSecrets: ResolvedSecretInfo[]
  readonly use: SecretUse
}> {
  const { environmentId, workspaceId } = run
  const environment = environmentId ? sources.environments?.getById(environmentId) : undefined
  if (environmentId && (environment === undefined || environment.workspaceId !== workspaceId)) {
    throw new NotFoundError(`environment ${environmentId} not found`)
  }
  // Every workflow the run can reach, read once, now: the secrets scan, the
  // approval and the Call Workflow nodes all see the same graphs, so an edit
  // made while the run waits for approval or runs cannot change where an
  // approved secret goes.
  const reachable = reachableWorkflows(sources.workflows, run.workflowId, run.workflow, workspaceId)
  const { secrets, resolvedSecrets } = await resolveRunSecrets(sources.resolveSecret, reachable.nodes, environmentId, workspaceId)
  const environmentVariables = environment
    ? sources.environments?.resolveEffectiveVariables(environment.environmentId) as Record<string, unknown>
    : undefined
  const variables = { ...run.workflow.variables, ...run.variables }
  return {
    reachable,
    variables,
    environmentVariables,
    secrets,
    resolvedSecrets,
    use: {
      secretNames: Object.keys(secrets ?? {}),
      destinations: requestDestinations(reachable.nodes, environmentVariables ?? {}, variables, run.data ?? {}),
      runsScripts: reachable.nodes.some(hasScript),
    },
  }
}

/**
 * Resolve every `{{secrets.NAME}}` referenced by `nodes` down the env >
 * workspace chain, and return a name -> plaintext map for the executor plus
 * safe resolution metadata (name/scope/resolved) for masked-secret
 * debugging — never values. Returns nothing when no resolver is wired or no
 * references exist.
 */
async function resolveRunSecrets(
  resolver: SecretUseSources["resolveSecret"],
  nodes: WorkflowGraph["nodes"],
  environmentId: string | null,
  workspaceId: string,
): Promise<{ secrets: Record<string, string> | undefined; resolvedSecrets: ResolvedSecretInfo[] }> {
  const names = new Set<string>()
  if (resolver) {
    for (const node of nodes) {
      for (const value of collectStrings(node.config)) {
        for (const name of extractSecretRefsFromString(value)) names.add(name)
      }
    }
  }
  const chain = { ...(environmentId ? { environmentId } : {}), workspaceId }
  const secrets: Record<string, string> = {}
  const resolvedSecrets: ResolvedSecretInfo[] = []
  for (const name of names) {
    const { plaintext, scopeType } = await resolver!(name, chain)
    resolvedSecrets.push({ name, scopeType, resolved: plaintext !== null })
    if (plaintext !== null) secrets[name] = plaintext
  }
  return { secrets: Object.keys(secrets).length > 0 ? secrets : undefined, resolvedSecrets }
}

/** Recursively collect every string value within a node config. */
function collectStrings(obj: unknown): string[] {
  if (typeof obj === "string") return [obj]
  if (Array.isArray(obj)) return obj.flatMap(collectStrings)
  if (obj !== null && typeof obj === "object") {
    return Object.values(obj).flatMap(collectStrings)
  }
  return []
}

/**
 * Where a run's requests go, for the approval prompt and the hosts the
 * approved run is then held to: every node's `url`,
 * with `{{env.*}}`, `{{variables.*}}` and `{{data.*}}` filled in where they are known before
 * the run, reduced to its scheme and host when it then parses: an answer for
 * https is not one for http. A URL built from values
 * the run itself produces stays as written — the user sees that it is not
 * fixed rather than a guess.
 */
export function requestDestinations(
  nodes: WorkflowGraph["nodes"],
  environmentVariables: Readonly<Record<string, unknown>>,
  variables: Readonly<Record<string, unknown>>,
  data: Readonly<Record<string, unknown>> = {},
): string[] {
  const scopes: Record<string, Readonly<Record<string, unknown>>> = { env: environmentVariables, variables, data }
  const destinations = new Set<string>()
  const urls = nodes.flatMap((node) => {
    // An OAuth 2.0 node also sends its client secret or token to the token endpoint.
    const oauth2 = (node.config?.["auth"] as { oauth2?: { tokenUrl?: unknown } } | undefined)?.oauth2
    // A gRPC node's `target` is a bare host:port: its TLS setting is its scheme.
    const target = node.config?.["target"]
    const scheme = node.config?.["tls"] ? "grpcs" : "grpc"
    return [node.config?.["url"], node.type === "grpc" && target ? `${scheme}://${String(target)}` : target, oauth2?.tokenUrl]
  })
  for (const url of urls) {
    if (typeof url !== "string" || url.length === 0) continue
    const filled = url.replace(PLACEHOLDER_REFERENCE_RE, (match, scope: string, name: string, path: string) => {
      const value = scope === "secrets" ? undefined : readDotPath(scopes[scope], `${name}${path}`)
      return typeof value === "string" || typeof value === "number" ? String(value) : match
    })
    try {
      const parsed = new URL(filled)
      // A gRPC target stands whole, as it is sent.
      destinations.add(parsed.host && !parsed.protocol.startsWith("grpc") ? `${parsed.protocol}//${parsed.host}` : filled)
    } catch {
      destinations.add(filled)
    }
  }
  return [...destinations]
}

/** A node with a non-empty pre-request or post-response script. */
function hasScript(node: WorkflowGraph["nodes"][number]): boolean {
  const scripts = node.config?.["scripts"] as { readonly preRequest?: unknown; readonly postResponse?: unknown } | undefined
  return [scripts?.preRequest, scripts?.postResponse].some((source) => typeof source === "string" && source.trim() !== "")
}

/**
 * What an approval stands for, reduced to one stable string: the secrets that
 * would be sent, the hosts they would reach, and whether scripts that can
 * read them run. Sorted, so mere reordering does not invalidate an answer;
 * any real change to that shape asks again.
 */
export function secretUseFingerprint({ secretNames, destinations, runsScripts }: SecretUse): string {
  return JSON.stringify([[...secretNames].sort(), [...destinations].sort(), runsScripts])
}
