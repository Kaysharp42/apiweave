import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { browserLocale, browserTimeZone } from "@shared/browser/browser_locale"

/**
 * The desktop's own language and time zone as a workflow's browser settings,
 * with stable fallbacks when this machine does not name them.
 */
export function machineBrowserSettings(preferred: readonly string[], appLocale: string, zone: string): WorkflowBrowserSettings {
  const locale = browserLocale(preferred[0] ?? appLocale) ?? "en-US"
  const timezoneId = browserTimeZone(zone) ?? "UTC"
  return { locale, timezoneId }
}
