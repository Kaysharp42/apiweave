import type { IpcMain } from "electron"
import { isTrustedSender } from "../ipc/register"
import type { InterfaceClient } from "../web"

/**
 * The privileged operations the user's own interfaces may call: the window,
 * over the preload bridges, and the tabs of a signed-in browser, over the web
 * interface's socket.
 *
 * Deliberately not the `core/ipc/handlers/` registry: that one is also the MCP
 * bridge's handler list, and nothing here may be reached by a local agent. No
 * MCP code holds a reference to this one.
 */
export class PrivilegedCalls {
  private readonly handlers = new Map<string, (client: InterfaceClient, args: readonly unknown[]) => unknown>()

  constructor(
    private readonly ipcMain: Pick<IpcMain, "handle">,
    private readonly window: InterfaceClient,
  ) {}

  handle<Args extends unknown[]>(channel: string, handler: (...args: Args) => unknown): void {
    this.handleFrom<Args>(channel, (_client, ...args) => handler(...args))
  }

  /** For an operation whose answer, events or dialog belong to whoever asked. */
  handleFrom<Args extends unknown[]>(
    channel: string,
    handler: (client: InterfaceClient, ...args: Args) => unknown,
  ): void {
    const run = (client: InterfaceClient, args: readonly unknown[]): unknown => handler(client, ...(args as Args))
    this.handlers.set(channel, run)
    this.ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error("untrusted sender")
      return run(this.window, args)
    })
  }

  has(channel: string): boolean {
    return this.handlers.has(channel)
  }

  /** A call from a browser tab, which the web interface has already authenticated. */
  async call(client: InterfaceClient, channel: string, args: readonly unknown[]): Promise<unknown> {
    const handler = this.handlers.get(channel)
    if (handler === undefined) throw new Error("This is only available in the desktop app")
    return handler(client, args)
  }
}
