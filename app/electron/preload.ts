import { contextBridge, ipcRenderer } from "electron"
import type { ContractResult } from "@shared/contract/errors"
import { AGENT_OUTPUT_PORT_MESSAGE_KEY } from "@shared/types/AgentOutputEvent"
import type { AgentsBridge } from "@shared/types/AgentsBridge"
import type { BackgroundSettings } from "@shared/types/BackgroundSettings"
import type { WindowChromeRequest } from "@shared/types/WindowChromeState"
import { createBridges } from "../core/ipc/bridges"
import {
  AGENT_CHANNELS,
  AGENT_OUTPUT_PORT_CHANNEL,
  INVOKE_CHANNEL,
  SCREEN_READER_ARG,
  WINDOW_CLOSE_ACK_CHANNEL,
  WINDOW_CLOSE_REPLY_CHANNEL,
  WINDOW_CLOSE_REQUEST_CHANNEL,
} from "../core/ipc/channels"

/**
 * Registers an ipcRenderer listener and returns its unsubscribe. Every event
 * bridge below needs the same three steps — wrap the handler, register it,
 * hand back a remover that closes over *that* handler — and a remover built
 * against a different function silently leaks a listener per renderer reload.
 * One implementation means that can only be right or wrong once.
 */
function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, value: T): void => callback(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const call = <T>(channel: string, ...args: readonly unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>

/** Shared with the browser's stand-in, so what the window can do, a browser can too. */
const bridges = createBridges({ call, subscribe })

/**
 * The untyped data-channel primitive. The renderer (Task 17) wraps `invoke` with
 * `createApiweaveClient` to get `window.apiweave.domain.action(payload)` sugar —
 * the proxy is built renderer-side because `contextBridge` cannot clone Proxies.
 */
contextBridge.exposeInMainWorld("__APIWEAVE_IPC__", {
  invoke: (domain: string, action: string, payload: unknown) =>
    call<ContractResult<unknown>>(INVOKE_CHANNEL, { domain, action, payload }),
  ...bridges.events,
})

type DesktopBridge = {
  /** `process.platform` — the renderer uses it to sit clear of macOS traffic lights. */
  readonly platform: string
  /**
   * Repaint the window background and native title-bar controls: theme, and
   * dimmed under a dialog. The preference rides along for the next launch.
   */
  readonly applyChrome: (request: WindowChromeRequest) => Promise<void>
  /** True when main detected assistive technology — see `screenReaderArgs` there. */
  readonly screenReader: boolean
  /**
   * Main asks before the window closes or the app quits. The handler resolves
   * whether that may go ahead; until it does, main waits.
   */
  readonly onCloseRequested: (handler: () => Promise<boolean>) => () => void
  /** Tray and start-at-login. Privileged like updates:*, so off the router. */
  readonly getBackground: () => Promise<BackgroundSettings>
  readonly setBackground: (settings: BackgroundSettings) => Promise<BackgroundSettings>
}

const desktopBridge: DesktopBridge = {
  ...bridges.background,
  platform: process.platform,
  applyChrome: (request) => ipcRenderer.invoke("window:applyChrome", request) as Promise<void>,
  screenReader: process.argv.includes(SCREEN_READER_ARG),
  onCloseRequested: (handler) => {
    const listener = (): void => {
      ipcRenderer.send(WINDOW_CLOSE_ACK_CHANNEL)
      // A handler that throws must not trap the user in an app they cannot quit.
      void handler().then(
        (proceed) => ipcRenderer.send(WINDOW_CLOSE_REPLY_CHANNEL, proceed),
        () => ipcRenderer.send(WINDOW_CLOSE_REPLY_CHANNEL, true),
      )
    }
    ipcRenderer.on(WINDOW_CLOSE_REQUEST_CHANNEL, listener)
    return () => ipcRenderer.removeListener(WINDOW_CLOSE_REQUEST_CHANNEL, listener)
  },
}

contextBridge.exposeInMainWorld("__APIWEAVE_DESKTOP__", desktopBridge)

/**
 * Privileged worlds rather than domains on `__APIWEAVE_IPC__`, because that
 * channel routes through `IpcRouter`, which the MCP bridge also serves over
 * loopback HTTP. Registering process spawning or a git push there would put it
 * one whitelist entry away from being callable by a local agent.
 */
contextBridge.exposeInMainWorld("__APIWEAVE_MCP__", bridges.mcp)
contextBridge.exposeInMainWorld("__APIWEAVE_UPDATES__", bridges.updates)
contextBridge.exposeInMainWorld("__APIWEAVE_AGENTS__", {
  ...bridges.agents,
  attach: (sessionId) => call(AGENT_CHANNELS.attach, sessionId),
} satisfies AgentsBridge)
contextBridge.exposeInMainWorld("__APIWEAVE_OAUTH__", bridges.oauth)
contextBridge.exposeInMainWorld("__APIWEAVE_NETWORK__", bridges.network)
contextBridge.exposeInMainWorld("__APIWEAVE_STORAGE__", bridges.storage)
contextBridge.exposeInMainWorld("__APIWEAVE_WEB__", bridges.web)
contextBridge.exposeInMainWorld("__APIWEAVE_BROWSER__", bridges.browser)
contextBridge.exposeInMainWorld("__APIWEAVE_GIT__", bridges.git)
contextBridge.exposeInMainWorld("__APIWEAVE_SCHEDULE__", bridges.schedule)

/**
 * The one thing that cannot travel over `contextBridge`: a session's output port.
 *
 * `contextBridge` clones what it passes, and a `MessagePort` is transferable but
 * not cloneable — it has to move, not copy. Preload and the page do share one
 * frame, though, so re-posting it with `window.postMessage` and the port in the
 * transfer list carries it across the isolation boundary. This is Electron's own
 * documented pattern for reaching the main world with a port.
 *
 * Registered once at load rather than per subscriber. A port is delivered to
 * exactly one context, so a second listener here would be a second claimant on
 * something that can only be claimed once.
 *
 * It exposes nothing the page did not already have: any script that could listen
 * for this message is running in the page and can call
 * `window.__APIWEAVE_AGENTS__` directly, which is strictly more capability.
 */
ipcRenderer.on(AGENT_OUTPUT_PORT_CHANNEL, (event, payload: { readonly sessionId: string }) => {
  const port = event.ports[0]
  if (port === undefined) return
  window.postMessage({ [AGENT_OUTPUT_PORT_MESSAGE_KEY]: payload.sessionId }, "*", [port])
})
