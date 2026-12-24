import type { IpcMain, IpcMainInvokeEvent } from "electron"
import type { WebInterfaceStatus } from "@shared/types/WebInterfaceStatus"
import { WEB_INTERFACE_CHANNELS } from "../core/ipc/channels"
import type { IpcRouter } from "../core/ipc/router"
import type { AppSettingsRepository } from "../core/repositories"
import { WebHost } from "../core/web"
import { isDevBuild } from "./dev_profile"

const ENABLED_SETTING = "web.enabled"
/** The port last used and the hashes of signed-in browsers' tokens. */
const STATE_SETTING = "web.state"
/** A development build leaves port 80 and its backup to the installed app. */
const DEV_PORT = 47281

interface WebInterfaceOptions {
  readonly router: IpcRouter
  readonly settings: AppSettingsRepository
  readonly serveFile: (pathname: string) => Promise<Response>
  readonly openExternal: (url: string) => Promise<void>
  /** Called whenever the interface starts or stops. */
  readonly onChange: () => void
}

/** The user's on/off choice for the web interface, and the server behind it. */
export class WebInterface {
  private readonly host: WebHost
  /** Turning it on and off again quickly must not overlap. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: WebInterfaceOptions) {
    const { router, settings, serveFile } = options
    this.host = new WebHost({
      router,
      serveFile,
      ...(isDevBuild() ? { ports: [DEV_PORT] } : {}),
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

  isRunning(): boolean {
    return this.host.url() !== null
  }

  openInBrowser(): Promise<void> {
    return this.options.openExternal(this.host.signInUrl())
  }

  publish(channel: string, payload: unknown): void {
    this.host.publish(channel, payload)
  }

  /** Quitting: closes connections and leaves browsers signed in for next time. */
  stop(): Promise<void> {
    return this.host.stop({ signOut: false })
  }

  private current(): WebInterfaceStatus {
    return {
      enabled: this.options.settings.getBoolean(ENABLED_SETTING),
      url: this.host.url(),
      previousUrl: this.host.previousUrl(),
    }
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => undefined)
    return next
  }
}

type Guard = <Args extends unknown[], R>(
  handler: (...args: Args) => R,
) => (event: IpcMainInvokeEvent, ...args: Args) => R | Promise<never>

/**
 * Settings > Web interface. Off the router like mcp:*: only the desktop window
 * may open the app to a browser.
 */
export function registerWebInterfaceHandlers(ipcMain: IpcMain, requireTrustedSender: Guard, web: WebInterface): void {
  ipcMain.handle(WEB_INTERFACE_CHANNELS.getStatus, requireTrustedSender(() => web.status()))
  ipcMain.handle(
    WEB_INTERFACE_CHANNELS.setEnabled,
    requireTrustedSender((enabled: unknown) => web.setEnabled(enabled === true)),
  )
  ipcMain.handle(WEB_INTERFACE_CHANNELS.openInBrowser, requireTrustedSender(() => web.openInBrowser()))
}