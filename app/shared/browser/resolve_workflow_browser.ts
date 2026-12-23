import type { BrowserSettingsSource, WorkflowBrowserResolution } from "../types"
import { browserLocale, browserTimeZone } from "./browser_locale"

interface FieldRule {
  readonly field: "locale" | "timezoneId"
  readonly singular: string
  readonly plural: string
  readonly canonical: (value: string) => string | undefined
}

const LOCALE: FieldRule = { field: "locale", singular: "language", plural: "languages", canonical: browserLocale }
const TIME_ZONE: FieldRule = { field: "timezoneId", singular: "time zone", plural: "time zones", canonical: browserTimeZone }

interface ResolvedField {
  readonly value: string
  readonly canonical: string | undefined
  readonly source: string
}

interface FieldConflict {
  readonly entries: readonly { readonly name: string; readonly value: string }[]
}

type FieldResolution =
  | { readonly kind: "ok"; readonly resolved: ResolvedField | undefined }
  | { readonly kind: "conflict"; readonly conflict: FieldConflict }

function resolveField(rule: FieldRule, root: BrowserSettingsSource, called: readonly BrowserSettingsSource[]): FieldResolution {
  const rootValue = root.browser?.[rule.field]
  if (rootValue !== undefined) {
    return { kind: "ok", resolved: { value: rootValue, canonical: rule.canonical(rootValue), source: root.name } }
  }
  const entries = called.flatMap((source) => {
    const value = source.browser?.[rule.field]
    return value === undefined ? [] : [{ name: source.name, value }]
  })
  if (entries.length === 0) return { kind: "ok", resolved: undefined }
  const distinct = new Map<string, string>()
  for (const entry of entries) {
    const key = rule.canonical(entry.value) ?? entry.value
    if (!distinct.has(key)) distinct.set(key, entry.value)
  }
  if (distinct.size > 1) return { kind: "conflict", conflict: { entries } }
  const first = entries[0]!
  return { kind: "ok", resolved: { value: first.value, canonical: rule.canonical(first.value), source: first.name } }
}

function quotedNames(entries: readonly { readonly name: string; readonly value: string }[]): string {
  const parts = entries.map((entry) => `"${entry.name}" (${entry.value})`)
  if (parts.length <= 2) return parts.join(" and ")
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]!}`
}

function conflictMessage(rule: FieldRule, conflict: FieldConflict, root: BrowserSettingsSource): string {
  return `the called workflows ${quotedNames(conflict.entries)} need different ${rule.plural}, but a run has one browser. Set the ${rule.singular} on "${root.name}".`
}

function unsupportedMessage(rule: FieldRule, resolved: ResolvedField): string {
  return `the workflow "${resolved.source}" sets the ${rule.singular} "${resolved.value}", which is not supported on this machine. Change it in Browser for this workflow.`
}

/**
 * The browser settings a run uses: per field the root's value, else the one
 * value the called workflows agree on, else absent. Values are checked against
 * this machine's ICU data and returned in canonical form; a conflict or an
 * unsupported value refuses the run before its first step.
 */
export function resolveWorkflowBrowser(
  root: BrowserSettingsSource,
  called: readonly BrowserSettingsSource[],
): WorkflowBrowserResolution {
  const rules: readonly FieldRule[] = [LOCALE, TIME_ZONE]
  const resolved: Partial<Record<"locale" | "timezoneId", ResolvedField>> = {}

  for (const rule of rules) {
    const result = resolveField(rule, root, called)
    if (result.kind === "conflict") {
      return { kind: "refused", code: "browser_settings_conflict", message: conflictMessage(rule, result.conflict, root) }
    }
    if (result.resolved !== undefined) resolved[rule.field] = result.resolved
  }

  for (const rule of rules) {
    const field = resolved[rule.field]
    if (field !== undefined && field.canonical === undefined) {
      return { kind: "refused", code: "browser_settings_unsupported", message: unsupportedMessage(rule, field) }
    }
  }

  const locale = resolved.locale?.canonical
  const timezoneId = resolved.timezoneId?.canonical
  return {
    kind: "settings",
    settings: {
      ...(locale !== undefined ? { locale } : {}),
      ...(timezoneId !== undefined ? { timezoneId } : {}),
    },
  }
}
