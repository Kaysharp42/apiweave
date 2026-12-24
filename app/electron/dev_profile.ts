import { app } from "electron"
import { mkdirSync } from "node:fs"
import path from "node:path"

/** Compiled in by esbuild.config.cjs: this checkout's profile folder, or null in a `--release` build. */
declare const __DEV_PROFILE__: string | null

/**
 * Where a development build keeps everything it stores, or null in a release.
 *
 * Every build is a development build unless it was bundled with `--release`,
 * packaged or not, so nothing built in a checkout opens the installed app's
 * data by accident. A release bundle run unpackaged is one too.
 */
export function devProfile(): string | null {
  const compiled = typeof __DEV_PROFILE__ === "undefined" ? null : __DEV_PROFILE__
  if (compiled !== null) return compiled
  return app.isPackaged ? null : path.join(app.getAppPath(), ".dev-profile")
}

export function isDevBuild(): boolean {
  return devProfile() !== null
}

/**
 * Keeps a development build's database, keyfile, logs and browser data inside
 * its own checkout, so it is deleted with the worktree. Call before anything
 * asks for a path. It overrides `--user-data-dir` too: no argument can point a
 * development build at the installed app's data.
 */
export function enterDevProfile(): void {
  const profile = devProfile()
  if (profile === null) return
  mkdirSync(profile, { recursive: true })
  app.setName("APIWeave Dev")
  app.setPath("userData", profile)
  app.setPath("sessionData", profile)
  app.setAppLogsPath(path.join(profile, "logs"))
}

/** Refuses a change to something the installed app shares, such as another program's configuration. */
export function refuseInDevBuild(what: string): void {
  if (isDevBuild()) throw new Error(`A development build cannot ${what}: that belongs to the installed APIWeave.`)
}
