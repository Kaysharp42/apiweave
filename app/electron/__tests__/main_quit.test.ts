import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"
import { GitSyncService } from "../../core/git/git_sync_service"
import { createCore } from "../../core/host/create_core"
import { PendingLayouts } from "../../core/mcp/pendingLayouts"
import { BrowserRecordingService, StorageService } from "../../core/services"
import { EditsSettler } from "../edits_settle"

/** Electron as far as `main.ts` needs it to start and to quit: whatever is not named here does nothing. */
const electron = vi.hoisted(() => {
  const nothing = (named: Record<string, unknown> = {}): object =>
    new Proxy(function () {}, {
      get: (_target, key) => {
        if (key === "then") return undefined
        if (key === Symbol.toPrimitive) return () => ""
        return (named[key as string] ??= nothing())
      },
      apply: () => nothing(),
      construct: () => nothing(),
    })
  const handlers = new Map<string, (event: { preventDefault(): void }) => void>()
  const folder = { path: "" }
  const app = nothing({
    getPath: () => folder.path,
    getVersion: () => "0.0.0-test",
    getLocale: () => "en",
    getPreferredSystemLanguages: () => ["en"],
    requestSingleInstanceLock: () => true,
    isPackaged: false,
    commandLine: nothing({ hasSwitch: () => false }),
    whenReady: () => Promise.resolve(),
    on: (name: string, handler: (event: { preventDefault(): void }) => void) => void handlers.set(name, handler),
    // The app asks itself again once the window has agreed to close.
    quit: () => handlers.get("before-quit")?.({ preventDefault: () => undefined }),
  }) as { quit(): void }
  const modules = {
    app,
    safeStorage: nothing({ isEncryptionAvailable: () => false }),
    ...Object.fromEntries(
      ["BrowserWindow", "Menu", "Notification", "Tray", "clipboard", "dialog", "ipcMain", "MessageChannelMain", "nativeImage", "nativeTheme", "net", "powerMonitor", "protocol", "screen", "session", "shell", "utilityProcess"].map((name) => [name, nothing()]),
    ),
  }
  return { modules, app, folder, nothing }
})

vi.mock("electron", () => ({ ...electron.modules, default: electron.modules }))
vi.mock("electron-updater", () => ({ autoUpdater: electron.nothing(), default: { autoUpdater: electron.nothing() } }))
// A development build's own profile, and the PATH of the user's login shell: neither is this test's.
vi.mock("../dev_profile", () => ({ enterDevProfile: () => undefined, isDevBuild: () => false, devProfile: () => "" }))
vi.mock("../../core/agents/login_path", () => ({ hydratePathFromLoginShell: () => null }))
// The database is checked and upgraded by a built worker, which a test does not have.
vi.mock("../database_startup", async () => {
  const { initDatabase } = await import("../../core/db")
  return { readStorageUsage: vi.fn(), startDatabase: async (userDataPath: string) => ({ database: initDatabase({ userDataPath }), progress: undefined }) }
})
vi.mock("../../core/host/create_core", async (original) => {
  const actual = await original<typeof import("../../core/host/create_core")>()
  return { ...actual, createCore: vi.fn(actual.createCore) }
})

afterAll(() => fs.rmSync(electron.folder.path, { recursive: true, force: true }))

describe("the desktop app over the core it shares with other hosts", () => {
  it("saves the window's edits before an agent's branch switch, and ends the core's services when it quits", async () => {
    electron.folder.path = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-quit-"))
    const windowEdits = vi.spyOn(EditsSettler.prototype, "run").mockResolvedValue(undefined)
    const ended = [
      vi.spyOn(GitSyncService.prototype, "dispose"),
      vi.spyOn(BrowserRecordingService.prototype, "shutdown"),
      vi.spyOn(StorageService.prototype, "dispose"),
      vi.spyOn(PendingLayouts.prototype, "flush"),
    ]
    const syncing = vi.spyOn(GitSyncService.prototype, "start")

    await import("../main")
    await vi.waitFor(() => expect(syncing).toHaveBeenCalled(), { timeout: 20_000 })

    // The window is on this computer, so a certificate file may be named in it.
    expect(vi.mocked(createCore).mock.calls[0]![0].certificatePaths).toBe(true)
    const work = async (): Promise<void> => undefined
    await vi.mocked(createCore).mock.calls[0]![0].agents!.withWindowEdits("workspace", work)
    expect(windowEdits).toHaveBeenCalledWith("workspace", work)

    for (const spy of ended) spy.mockClear()
    electron.app.quit()
    await vi.waitFor(() => {
      for (const spy of ended) expect(spy).toHaveBeenCalled()
    })
  }, 30_000)
})
