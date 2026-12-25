import type { MessagePortMain } from "electron"
import { AGENT_OUTPUT_CHANNEL } from "../core/ipc/channels"
import type { InterfaceClient } from "../core/web"

/**
 * Terminal output for browser tabs. A `MessagePort` cannot leave the app, so
 * main holds the port and passes each chunk on over the tab's socket. The
 * window never comes through here: its terminals hold their ports themselves.
 */
export class AgentOutputStreams {
  private readonly ports = new Map<InterfaceClient, Map<string, MessagePortMain>>()

  /** `streamId` is the tab's own name for this terminal, so a late chunk never reaches the next one. */
  attach(client: InterfaceClient, streamId: string, port: MessagePortMain): void {
    const streams = this.ports.get(client) ?? new Map<string, MessagePortMain>()
    this.ports.set(client, streams.set(streamId, port))
    port.on("message", ({ data }) => client.send(AGENT_OUTPUT_CHANNEL, { streamId, event: data }))
    port.start()
  }

  detach(client: InterfaceClient, streamId: string): void {
    const streams = this.ports.get(client)
    streams?.get(streamId)?.close()
    streams?.delete(streamId)
  }

  /** The tab closed or lost its connection. */
  closed(client: InterfaceClient): void {
    for (const port of this.ports.get(client)?.values() ?? []) port.close()
    this.ports.delete(client)
  }
}
