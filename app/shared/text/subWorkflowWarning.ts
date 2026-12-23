/** The line a Call Workflow step carries when steps inside the called workflow passed with a warning. */
export function subWorkflowWarning(sub: { readonly warningCount?: number | undefined; readonly workflowName?: string | undefined }): string | undefined {
  if (!sub.warningCount) return undefined
  const steps = sub.warningCount === 1 ? "1 step passed with a warning" : `${sub.warningCount} steps passed with warnings`
  return `Sub-workflow ${sub.workflowName}: ${steps}.`
}
