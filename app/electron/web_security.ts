import type { Session } from "electron"

/**
 * Whether `url` is the renderer's own `app://local` document. Compared by
 * protocol and host, not by `URL.origin`: Node serialises the origin of every
 * non-special scheme — `app:`, `file:`, `data:`, `javascript:` — as "null", so
 * an origin comparison says yes to all of them.
 */
export function isAppUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === "app:" && parsed.host === "local"
  } catch {
    return false
  }
}

export { CONTENT_SECURITY_POLICY, WEB_CONTENT_SECURITY_POLICY } from "../core/web/content_security"

/**
 * The only web permissions the app uses: copy buttons write the clipboard, and
 * Monaco's context-menu Paste reads it. Only the app's own document gets them —
 * never the sandboxed HTML-response preview or anything else that might load.
 */
const GRANTED_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-read", "clipboard-sanitized-write"])

export function isPermissionGranted(permission: string, requestingUrl: string): boolean {
  return GRANTED_PERMISSIONS.has(permission) && isAppUrl(requestingUrl)
}

/** Denies every permission request and check except {@link GRANTED_PERMISSIONS}.
 * Without handlers Electron grants most permissions to any page by default. */
export function restrictPermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(isPermissionGranted(permission, details.requestingUrl))
  })
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    isPermissionGranted(permission, requestingOrigin),
  )
}
