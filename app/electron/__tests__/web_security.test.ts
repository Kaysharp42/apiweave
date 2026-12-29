import { describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Session } from "electron"
import { THEME_IDS } from "@shared/constants/themeIds"
import { CONTENT_SECURITY_POLICY, isAppUrl, isPermissionGranted, restrictPermissions } from "../web_security"
import { WEB_THEME_META } from "@shared/constants/webInterface"

describe("isAppUrl", () => {
  it("accepts the renderer's own document", () => {
    expect(isAppUrl("app://local/")).toBe(true)
    expect(isAppUrl("app://local/index.html#/workflows")).toBe(true)
  })

  it("rejects every other URL, including the ones whose origin Node serialises as null", () => {
    // `new URL(x).origin` is "null" for all of these and for app://local alike,
    // which is exactly the comparison this replaced.
    for (const url of ["file:///etc/passwd", "data:text/html,hi", "javascript:alert(1)", "app://evil/", "about:srcdoc"]) {
      expect(isAppUrl(url)).toBe(false)
    }
    expect(isAppUrl("https://example.com")).toBe(false)
    expect(isAppUrl("not a url")).toBe(false)
  })
})

describe("permissions", () => {
  it("grants clipboard access to the app document only", () => {
    expect(isPermissionGranted("clipboard-sanitized-write", "app://local/")).toBe(true)
    expect(isPermissionGranted("clipboard-read", "app://local")).toBe(true)
    expect(isPermissionGranted("clipboard-read", "about:srcdoc")).toBe(false)
    expect(isPermissionGranted("clipboard-read", "https://example.com")).toBe(false)
  })

  it("denies everything else, even to the app document", () => {
    for (const permission of ["media", "geolocation", "notifications", "openExternal", "fullscreen", "hid", "serial"]) {
      expect(isPermissionGranted(permission, "app://local/")).toBe(false)
    }
  })

  it("installs both handlers on the session", () => {
    const setPermissionRequestHandler = vi.fn()
    const setPermissionCheckHandler = vi.fn()
    restrictPermissions({ setPermissionRequestHandler, setPermissionCheckHandler } as unknown as Session)

    const request = setPermissionRequestHandler.mock.calls[0]?.[0] as (
      contents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl: string },
    ) => void
    const callback = vi.fn()
    request(null, "media", callback, { requestingUrl: "app://local/" })
    request(null, "clipboard-sanitized-write", callback, { requestingUrl: "app://local/" })
    expect(callback.mock.calls).toEqual([[false], [true]])

    const check = setPermissionCheckHandler.mock.calls[0]?.[0] as (
      contents: unknown,
      permission: string,
      origin: string,
    ) => boolean
    expect(check(null, "clipboard-read", "app://local")).toBe(true)
    expect(check(null, "geolocation", "app://local")).toBe(false)
  })
})

describe("CONTENT_SECURITY_POLICY", () => {
  it("is a full policy, not just scripts and workers", () => {
    for (const directive of ["default-src", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]) {
      expect(CONTENT_SECURITY_POLICY).toContain(directive)
    }
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-eval'")
    // Fonts are bundled and served from app://local; no third-party host.
    expect(CONTENT_SECURITY_POLICY).not.toContain("fonts.googleapis.com")
    expect(CONTENT_SECURITY_POLICY).not.toContain("fonts.gstatic.com")
    expect(CONTENT_SECURITY_POLICY).toContain("font-src 'self' app: data:")
  })

  // The pre-paint theme bootstrap in index.html has to run before the first
  // frame, so it is inline; an inline script is only allowed by its exact
  // sha256, and the renderer would silently lose the no-flash paint if the
  // hash and the script drifted apart. Recompute both here.
  it("allows exactly the pre-paint theme script by hash, never 'unsafe-inline'", () => {
    const html = readFileSync(join("index.html"), "utf-8")
    const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    expect(inline, "index.html has one inline classic script").toBeDefined()
    const hash = createHash("sha256").update(inline ?? "", "utf8").digest("base64")
    expect(CONTENT_SECURITY_POLICY).toContain(`'sha256-${hash}'`)
    const scriptSrc = CONTENT_SECURITY_POLICY.split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("script-src "))
    expect(scriptSrc).toBeDefined()
    expect(scriptSrc).not.toContain("'unsafe-inline'")
  })

  // The script repeats the preference whitelist and storage key because it runs
  // before any module. A theme added to the type and the picker but not to the
  // script would only be honoured after React mounts — i.e. with a flash, which
  // is the one thing the script exists to prevent.
  it("keeps the script's whitelist and storage key in step with the app", () => {
    const html = readFileSync(join("index.html"), "utf-8")
    const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""
    for (const id of ["system", ...THEME_IDS]) {
      expect(inline, `the pre-paint script must know ${id}`).toContain(`"${id}"`)
    }
    expect(inline).toContain(`meta[name="${WEB_THEME_META}"]`)
    expect(inline).toContain("apiweave:v1:themePreference")
    expect(inline).toContain("themePreference")
  })
})
