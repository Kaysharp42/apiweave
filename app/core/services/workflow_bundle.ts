/**
 * The file Export writes and Import reads, built from a workflow and nothing else, so that a browser
 * page that lost its host can still write it. Nothing here may need Node.js.
 */

import type { CanvasLayout } from "@shared/types/CanvasLayout"
import type { JsonValue } from "@shared/types/JsonValue"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { isSecretKey } from "@shared/credentials/credentials"
import { assertNoSecretValues } from "@shared/workspace-repo/secret_storage"
import {
  collectSecretRefs,
  sanitizeExportValue,
  sanitizeVariablesForExport,
  type SecretReference,
} from "./secret_utils"

export interface ExportedEnvironment {
  readonly environmentId: string
  readonly name: string
  readonly description?: string | null | undefined
  readonly variables: Record<string, JsonValue>
  readonly swaggerDocUrl?: string | null | undefined
}

export interface WorkflowBundle {
  readonly workflow: {
    readonly workflowId?: string | undefined
    readonly name: string
    readonly description?: string | undefined
    readonly nodes: readonly JsonValue[]
    readonly edges: readonly JsonValue[]
    readonly variables: Record<string, JsonValue>
    readonly tags?: readonly string[] | undefined
    readonly environmentId?: string | null | undefined
    readonly selectedEnvironmentId?: string | null | undefined
    readonly canvasLayout?: CanvasLayout | null | undefined
    readonly browser?: WorkflowBrowserSettings | undefined
  }
  readonly environments?: readonly ExportedEnvironment[] | undefined
  readonly secretReferences?: readonly (SecretReference | string)[] | undefined
  readonly metadata?: {
    readonly exportedAt: string
    readonly workflowCount?: number | undefined
    readonly environmentCount?: number | undefined
    readonly secretReferenceCount?: number | undefined
  } | undefined
}

type BundledWorkflow = Pick<Workflow, "workflowId" | "name" | "description" | "nodes" | "edges" | "variables" | "tags" | "selectedEnvironmentId" | "canvasLayout" | "browser">

interface BundledEnvironment {
  readonly environmentId: string
  readonly name: string
  readonly description?: string | null | undefined
  readonly variables?: Readonly<Record<string, unknown>> | null | undefined
  readonly swaggerDocUrl?: string | null | undefined
}

const asJson = <T = JsonValue>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T

/** The environment without its credentials; the names it keeps them under join `secretRefs`. */
function bundledEnvironment(environment: BundledEnvironment, workspaceId: string, secretRefs: SecretReference[], seen: Set<string>): ExportedEnvironment {
  const variables = asJson<Record<string, JsonValue>>(environment.variables ?? {})
  for (const [key, value] of Object.entries(variables)) {
    if (!isSecretKey(key) || typeof value !== "string") continue
    const dedupeKey = `${key} workspace ${workspaceId}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    secretRefs.push({ name: key, scopeType: "workspace", scopeId: workspaceId })
  }
  return {
    environmentId: environment.environmentId,
    name: environment.name,
    description: environment.description ?? null,
    variables: sanitizeVariablesForExport(variables),
    swaggerDocUrl: environment.swaggerDocUrl ?? null,
  }
}

/** Credentials written into the workflow or the environment are left out, and secrets are named only. */
export function bundleWorkflow(workflow: BundledWorkflow, workspaceId: string, environment?: BundledEnvironment): WorkflowBundle {
  const rawVariables = asJson<Record<string, JsonValue>>(workflow.variables ?? {})
  const nodes = workflow.nodes.map((node) => {
    const plain = asJson<Record<string, JsonValue>>(node)
    if (plain["config"] !== undefined && typeof plain["config"] === "object" && plain["config"] !== null) {
      plain["config"] = sanitizeExportValue(plain["config"])
    }
    return plain as JsonValue
  })

  const secretRefs: SecretReference[] = []
  const seen = new Set<string>()
  collectSecretRefs(rawVariables, "workspace", workspaceId, secretRefs, seen)
  for (const node of workflow.nodes) collectSecretRefs(asJson(node), "workspace", workspaceId, secretRefs, seen)

  const environments = environment === undefined ? [] : [bundledEnvironment(environment, workspaceId, secretRefs, seen)]

  const bundle: WorkflowBundle = {
    workflow: {
      workflowId: workflow.workflowId,
      name: workflow.name,
      description: workflow.description ?? "",
      nodes,
      edges: workflow.edges.map((edge) => asJson(edge)),
      variables: sanitizeVariablesForExport(rawVariables),
      tags: workflow.tags,
      selectedEnvironmentId: workflow.selectedEnvironmentId ?? null,
      canvasLayout: workflow.canvasLayout ?? null,
      ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}),
    },
    environments,
    secretReferences: secretRefs,
    metadata: {
      exportedAt: new Date().toISOString(),
      workflowCount: 1,
      environmentCount: environments.length,
      secretReferenceCount: secretRefs.length,
    },
  }

  assertNoSecretValues(asJson(bundle))
  return bundle
}
