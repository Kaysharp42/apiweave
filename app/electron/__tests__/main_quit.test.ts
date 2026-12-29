import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"
import { GitSyncService } from "../../core/git/git_sync_service"
import { createCore } from "../../core/host/create_core"
import { PendingLayouts } from "../../core/mcp/pendingLayouts"
import { BrowserRecordingService, StorageService } from "../../core/services"
import { EditsSettler } from "../edits_settle"
import { WebInterface } from "../web_interface"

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
  const question = vi.fn<() => Promise<{ response: number }>>()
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
    dialog: nothing({ showMessageBox: question }),
    ...Object.fromEntries(
      ["BrowserWindow", "Menu", "Notification", "Tray", "clipboard", "ipcMain", "MessageChannelMain", "nativeImage", "nativeTheme", "net", "powerMonitor", "protocol", "screen", "session", "shell", "utilityProcess"].map((name) => [name, nothing()]),
    ),
  }
  return { modules, app, folder, nothing, question }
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

/** For what takes as long as the machine is busy. A wait ends as soon as what it waits for happens. */
const PATIENCE = { timeout: 60_000 }

afterAll(() => fs.rmSync(electron.folder.path, { recursive: true, force: true }))

describe("the desktop app over the core it shares with other hosts", () => {
  it("saves the window's edits before an agent's branch switch, asks before quitting over a tab's unsaved work, and ends the core's services", async () => {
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
    await vi.waitFor(() => expect(syncing).toHaveBeenCalled(), PATIENCE)

    // The window is on this computer, so a certificate file may be named in it.
    expect(vi.mocked(createCore).mock.calls[0]![0].certificatePaths).toBe(true)
    const work = async (): Promise<void> => undefined
    await vi.mocked(createCore).mock.calls[0]![0].agents!.withWindowEdits("workspace", work)
    expect(windowEdits).toHaveBeenCalledWith("workspace", work)

    for (const spy of ended) spy.mockClear()
    vi.spyOn(WebInterface.prototype, "hasUnsavedTabs").mockReturnValue(true)
    electron.question.mockResolvedValueOnce({ response: 0 }).mockResolvedValue({ response: 1 })
    electron.app.quit()
    await vi.waitFor(() => expect(electron.question).toHaveBeenCalledOnce(), PATIENCE)
    // The answer is taken in before the next turn.
    await new Promise((resolve) => setImmediate(resolve))
    for (const spy of ended) expect(spy).not.toHaveBeenCalled()

    electron.app.quit()
    await vi.waitFor(() => {
      for (const spy of ended) expect(spy).toHaveBeenCalled()
    }, PATIENCE)
  }, 180_000)
})
