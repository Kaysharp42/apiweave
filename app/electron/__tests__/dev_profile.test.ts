import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const app = vi.hoisted(() => ({
  isPackaged: false,
  getAppPath: () => "/checkout/app",
  setName: vi.fn(),
  setPath: vi.fn(),
  setAppLogsPath: vi.fn(),
  setLoginItemSettings: vi.fn(),
}))
vi.mock("electron", () => ({ app }))
vi.mock("node:fs", async (original) => ({ ...(await original<typeof import("node:fs")>()), mkdirSync: vi.fn() }))

const { enterDevProfile } = await import("../dev_profile")
const { setOpenAtLogin } = await import("../background")
const { registerAgentConnectionHandlers } = await import("../mcp_agent_connections")

const COMPILED = path.join("/worktree", "app", ".dev-profile")

describe("a development build", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ["run from source", false, null, path.join("/checkout/app", ".dev-profile")],
    ["packaged without --release", true, COMPILED, COMPILED],
  ])("keeps its data in the checkout when %s", (_name, packaged, compiled, profile) => {
    app.isPackaged = packaged
    vi.stubGlobal("__DEV_PROFILE__", compiled)

    enterDevProfile()

    expect(app.setPath.mock.calls).toEqual([["userData", profile], ["sessionData", profile]])
    expect(app.setAppLogsPath).toHaveBeenCalledWith(path.join(profile, "logs"))
  })

  it("leaves a packaged release on its own profile", () => {
    app.isPackaged = true
    vi.stubGlobal("__DEV_PROFILE__", null)

    enterDevProfile()

    expect(app.setPath).not.toHaveBeenCalled()
  })

  it("does not touch the login item or the agents' configuration the installed app uses", () => {
    app.isPackaged = false
    const handlers = new Map<string, (clientId: string) => unknown>()
    const ipcMain = { handle: (channel: string, handler: (clientId: string) => unknown) => handlers.set(channel, handler) }
    registerAgentConnectionHandlers(ipcMain as never, ((handler: unknown) => handler) as never, "/launcher.cjs")

    expect(() => setOpenAtLogin(true)).toThrow("development build")
    expect(app.setLoginItemSettings).not.toHaveBeenCalled()
    expect(() => handlers.get("mcp:connectAgent")?.("codex")).toThrow("development build")
    expect(() => handlers.get("mcp:disconnectAgent")?.("codex")).toThrow("development build")
  })
})
