import type { BrowserSettingsSource } from "../types/BrowserSettingsSource"
import type { WorkflowBrowserSettings } from "../types/WorkflowBrowserSettings"

/** The fields of a workflow the browser-settings source walk reads. */
export interface BrowserWorkflowSource {
  readonly name?: string | null | undefined
  readonly nodes: readonly unknown[]
  readonly browser?: WorkflowBrowserSettings | undefined
}

function nodeTypeAndTarget(node: unknown): { readonly type?: unknown; readonly target?: unknown } {
  if (typeof node !== "object" || node === null) return {}
  const record = node as { readonly type?: unknown; readonly config?: unknown }
  const config = record.config
  const target =
    typeof config === "object" && config !== null
      ? (config as { readonly targetWorkflowId?: unknown }).targetWorkflowId
      : undefined
  return { type: record.type, target }
}

/**
 * The workflows that have a browser step, or call one at any depth. A fixpoint
 * walk follows calls through cycles and stops as soon as nothing new is found.
 */
export function workflowsWithBrowserSteps(
  workflows: ReadonlyMap<string, Pick<BrowserWorkflowSource, "nodes">>,
): Set<string> {
  const reaches = new Set<string>()
  for (const [id, workflow] of workflows) {
    if (workflow.nodes.some((node) => nodeTypeAndTarget(node).type === "browser")) reaches.add(id)
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [id, workflow] of workflows) {
      if (reaches.has(id)) continue
      const callsBrowser = workflow.nodes.some((node) => {
        const { type, target } = nodeTypeAndTarget(node)
        return type === "workflow" && typeof target === "string" && reaches.has(target)
      })
      if (callsBrowser) {
        reaches.add(id)
        changed = true
      }
    }
  }
  return reaches
}

/**
 * The called workflows whose browser settings count: those that have a browser
 * step or call one at any depth. The runner and the analyzer both use this so
 * a middle workflow's settings count and an HTTP-only branch's do not.
 */
export function calledBrowserSources(
  workflows: ReadonlyMap<string, BrowserWorkflowSource>,
  rootWorkflowId: string,
): BrowserSettingsSource[] {
  const reaches = workflowsWithBrowserSteps(workflows)
  const sources: BrowserSettingsSource[] = []
  for (const [id, workflow] of workflows) {
    if (id === rootWorkflowId || !reaches.has(id)) continue
    sources.push({
      name: workflow.name ?? id,
      ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}),
    })
  }
  return sources
}
