import { afterEach, describe, expect, it, vi } from "vitest"
import { IpcRouter } from "../../core/ipc/router"
import { WebHost } from "../../core/web"
import type { AppSettingsRepository } from "../../core/repositories"
import { WEB_INTERFACE_CHANNELS } from "../../core/ipc/channels"
import { WebInterface, registerWebInterfaceHandlers, webPageMemory } from "../web_interface"

const clipboard = vi.hoisted(() => ({ writeText: vi.fn<(text: string) => void>() }))
vi.mock("electron", () => ({ clipboard }))
// A development build listens on a port of its own, and leaves the installed app's alone.
vi.mock("../dev_profile", () => ({ isDevBuild: () => true }))

let web: WebInterface | undefined

afterEach(async () => {
  await web?.stop()
})

function start(stored: Record<string, string>) {
  const values = new Map(Object.entries(stored))
  const settings = {
    get: (key: string) => values.get(key),
    set: (key: string, value: string) => void values.set(key, value),
    getBoolean: (key: string) => values.get(key) === "true",
    setBoolean: (key: string, value: boolean) => void values.set(key, String(value)),
  } as unknown as AppSettingsRepository
  const openExternal = vi.fn(async (_url: string) => undefined)
  web = new WebInterface({
    router: new IpcRouter(),
    calls: {} as never,
    onClientClosed: () => undefined,
    settings,
    memory: webPageMemory(settings),
    serveFile: async () => new Response(""),
    openExternal,
    onChange: () => undefined,
  })
  return { web, values, openExternal }
}

describe("the desktop app's web interface", () => {
  it("drops the sign-ins that were written down, as soon as the app starts", () => {
    const { values } = start({ "web.state": JSON.stringify({ port: 47281, signedIn: [{ hash: "earlier", expiresAt: 9e12 }] }) })

    expect(JSON.parse(values.get("web.state")!)).toEqual({ port: 47281, signedIn: [] })
  })

  it("counts a tab's unsaved work only while that tab is connected and says so", async () => {
    const { web } = start({})
    const tab = { kind: "tab" as const, isOpen: () => true, send: () => undefined }
    await web.setEnabled(true)
    vi.spyOn(WebHost.prototype, "clients").mockReturnValue([tab])
    // Told the way a tab tells it.
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const register = (channel: string, handler: (...args: never[]) => unknown): void => void handlers.set(channel, handler as never)
    registerWebInterfaceHandlers({ handle: register, handleFrom: register } as never, web)
    const note = (unsaved: boolean): unknown => handlers.get(WEB_INTERFACE_CHANNELS.noteUnsaved)!(tab, unsaved)

    note(true)
    expect(web.hasUnsavedTabs()).toBe(true)
    note(false)
    expect(web.hasUnsavedTabs()).toBe(false)
    note(true)
    vi.mocked(WebHost.prototype.clients).mockReturnValue([])
    expect(web.hasUnsavedTabs()).toBe(false)
  })

  it("writes no sign-in down, and links to the name of the latest start only", async () => {
    const { web, values, openExternal } = start({})
    const copied = (): URL => {
      web.copySignInLink()
      return new URL(clipboard.writeText.mock.lastCall![0])
    }
    await web.setEnabled(true)
    const first = copied()
    await fetch(`http://127.0.0.1:${first.port}/`)

    await web.setEnabled(false)
    await web.setEnabled(true)
    await web.openInBrowser()
    const opened = new URL(openExternal.mock.lastCall![0])

    expect(opened.hostname).not.toBe(first.hostname)
    expect(copied().hostname).toBe(opened.hostname)
    expect(new URL((await web.status()).url!).hostname).toBe(opened.hostname)
    expect(JSON.parse(values.get("web.state")!).signedIn).toEqual([])
  })
})
