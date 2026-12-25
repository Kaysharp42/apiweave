import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent"
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume"
import { BROWSER_RECORDING_CHANNEL } from "../core/ipc/channels"
import type { BrowserRecordingService } from "../core/services"
import type { InterfaceClient } from "../core/web"

type RecordingCalls = Pick<BrowserRecordingService, "status" | "ack" | "discard">

/**
 * Which open interface a recording belongs to. The canvas inserts the recorded
 * steps itself, so two interfaces showing the same workflow would each insert
 * them: only the one that started it gets its events and its unsaved steps.
 * Once that one is gone, the next to ask takes over, which is also how a
 * reloaded tab gets its own recording back.
 */
export class RecordingHolder {
  private holder: InterfaceClient | null = null
  private starting = 0

  constructor(private readonly recording: () => RecordingCalls) {}

  publish(event: BrowserRecordingEvent): void {
    this.holder?.send(BROWSER_RECORDING_CHANNEL, event)
  }

  /** Runs an operation that opens a browser. While another interface holds one, the service refuses it. */
  async start<T>(client: InterfaceClient, operation: () => Promise<T>): Promise<T> {
    if (this.isFree()) this.holder = client
    this.starting += 1
    try {
      return await operation()
    } finally {
      this.starting -= 1
    }
  }

  status(client: InterfaceClient): BrowserRecordingResume | null {
    return this.claim(client) ? this.recording().status() : null
  }

  ack(client: InterfaceClient, input: unknown): void {
    if (this.claim(client)) this.recording().ack(input)
  }

  /** Closing a workflow in one interface must not discard what another is recording into it. */
  discard(client: InterfaceClient, input: unknown): void {
    if (this.claim(client)) this.recording().discard(input)
  }

  private claim(client: InterfaceClient): boolean {
    if (this.holder !== client && !this.isFree()) return false
    this.holder = client
    return true
  }

  private isFree(): boolean {
    if (this.holder === null || !this.holder.isOpen()) return true
    return this.starting === 0 && this.recording().status() === null
  }
}
