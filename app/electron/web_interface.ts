import { clipboard } from "electron"
import type { WebInterfaceStatus } from "@shared/types/WebInterfaceStatus"
import { WEB_INTERFACE_CHANNELS } from "../core/ipc/channels"
import type { IpcRouter } from "../core/ipc/router"
import type { AppSettingsRepository } from "../core/repositories"
import { WebHost, type InterfaceClient } from "../core/web"
import { isDevBuild } from "./dev_profile"
import { pageMemory } from "../core/host/page_memory"
import type { PrivilegedCalls } from "../core/host/privileged_calls"

const ENABLED_SETTING = "web.enabled"
/** The port last used. */
const STATE_SETTING = "web.state"
/** What the pages in browsers remember. Each start has a new address, so a browser cannot keep it. */
const PAGE_MEMORY_SETTING = "web.page_memory"
/** A development build leaves port 80 and its backup to the installed app. */
const DEV_PORT = 47281

interface WebInterfaceOptions {
  readonly router: IpcRouter
  readonly calls: PrivilegedCalls
  /** A tab closed or lost its connection. */
  readonly onClientClosed: (client: InterfaceClient) => void
  readonly settings: AppSettingsRepository
  /** From {@link webPageMemory}; the router's `app.remember` writes to it. */
  readonly memory: ReturnType<typeof pageMemory>
  readonly serveFile: (pathname: string) => Promise<Response>
  readonly openExternal: (url: string) => Promise<void>
  /** Called whenever the interface starts or stops. */
  readonly onChange: () => void
}

export function webPageMemory(settings: AppSettingsRepository): ReturnType<typeof pageMemory> {
  return pageMemory({ read: () => settings.get(PAGE_MEMORY_SETTING), write: (text) => settings.set(PAGE_MEMORY_SETTING, text) })
}

/** The user's on/off choice for the web interface, and the server behind it. */
export class WebInterface {
  private readonly host: WebHost
  /** The tabs that last said they hold unsaved work. */
  private readonly unsaved = new WeakSet<InterfaceClient>()
  /** Turning it on and off again quickly must not overlap. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: WebInterfaceOptions) {
    const { router, calls, settings, serveFile, onClientClosed } = options
    this.host = new WebHost({
      router,
      calls: { call: (client, channel, args) => calls.call(client, channel, args), closed: onClientClosed },
      serveFile,
      ...(isDevBuild() ? { ports: [DEV_PORT] } : {}),
      signInsEndWithHost: true,
      remembered: options.memory.all,
      theme: options.memory.theme,
      state: {
        read: () => settings.get(STATE_SETTING),
        write: (state) => settings.set(STATE_SETTING, state),
      },
    })
  }

  /** Starts the server when the user left it on. */
  restore(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.options.settings.getBoolean(ENABLED_SETTING)) return
      await this.host.start()
      this.options.onChange()
    })
  }

  status(): Promise<WebInterfaceStatus> {
    return this.enqueue(() => this.current())
  }

  setEnabled(enabled: boolean): Promise<WebInterfaceStatus> {
    return this.enqueue(async () => {
      if (enabled) await this.host.start()
      else await this.host.stop({ signOut: true })
      this.options.settings.setBoolean(ENABLED_SETTING, enabled)
      this.options.onChange()
      return this.current()
    })
  }

  setSignInRequired(required: boolean): Promise<WebInterfaceStatus> {
    return this.enqueue(() => {
      this.host.setSignInRequired(required)
      return this.current()
    })
  }

  isRunning(): boolean {
    return this.host.url() !== null
  }

  openInBrowser(): Promise<void> {
    return this.options.openExternal(this.host.signInUrl())
  }

  copySignInLink(): void {
    clipboard.writeText(this.host.signInUrl())
  }

  publish(channel: string, payload: unknown): void {
    this.host.publish(channel, payload)
  }

  /** Every tab connected now. */
  clients(): readonly InterfaceClient[] {
    return this.host.clients()
  }

  noteUnsaved(client: InterfaceClient, unsaved: boolean): void {
    if (unsaved) this.unsaved.add(client)
    else this.unsaved.delete(client)
  }

  /** Whether a connected tab holds work that quitting would cut off from the app. */
  hasUnsavedTabs(): boolean {
    return this.host.clients().some((client) => this.unsaved.has(client))
  }

  /** Quitting: closes every connection. The sign-ins end with the process. */
  stop(): Promise<void> {
    return this.host.stop({ signOut: false })
  }

  private current(): WebInterfaceStatus {
    return {
      enabled: this.options.settings.getBoolean(ENABLED_SETTING),
      signInRequired: this.host.signInRequired,
      url: this.host.url(),
    }
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => undefined)
    return next
  }
}

/**
 * Settings > Web interface. Off the router like mcp:*: no agent may open the
 * app to a browser.
 */
export function registerWebInterfaceHandlers(calls: Pick<PrivilegedCalls, "handle" | "handleFrom">, web: WebInterface): void {
  calls.handleFrom(WEB_INTERFACE_CHANNELS.noteUnsaved, (client, unsaved: unknown) => web.noteUnsaved(client, unsaved === true))
  calls.handle(WEB_INTERFACE_CHANNELS.getStatus, () => web.status())
  calls.handle(
    WEB_INTERFACE_CHANNELS.setEnabled,
    (enabled: unknown) => web.setEnabled(enabled === true),
  )
  calls.handle(WEB_INTERFACE_CHANNELS.openInBrowser, () => web.openInBrowser())
  calls.handle(WEB_INTERFACE_CHANNELS.copySignInLink, () => web.copySignInLink())
  calls.handleFrom(WEB_INTERFACE_CHANNELS.setSignInRequired, (client, required: unknown) => {
    if (client.kind !== "window") throw new Error("Change sign-in requirements in the desktop app")
    return web.setSignInRequired(required !== false)
  })
}
