import { expect, it, vi } from "vitest"
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent"
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume"
import type { InterfaceClient } from "../../core/web"
import { RecordingHolder } from "../../core/host/recording_holder"

it("gives a recording to the interface that started it, and to the next to ask once that one is gone", async () => {
  let resume: BrowserRecordingResume | null = null
  const recording = { status: () => resume, ack: vi.fn(), discard: vi.fn() }
  const holder = new RecordingHolder(() => recording)
  let windowOpen = true
  const window: InterfaceClient = { kind: "window", isOpen: () => windowOpen, send: vi.fn() }
  const tab: InterfaceClient = { kind: "tab", isOpen: () => true, send: vi.fn() }
  const event = { kind: "ended" } as BrowserRecordingEvent

  await holder.start(window, async () => {
    // The browser is still opening, so the service has nothing to report yet.
    expect(holder.status(tab)).toBeNull()
    resume = {} as BrowserRecordingResume
  })
  holder.publish(event)
  holder.discard(tab, "wf")

  expect(window.send).toHaveBeenCalledOnce()
  expect(tab.send).not.toHaveBeenCalled()
  expect(holder.status(tab)).toBeNull()
  expect(recording.discard).not.toHaveBeenCalled()

  windowOpen = false
  expect(holder.status(tab)).toBe(resume)
  holder.publish(event)
  holder.ack(tab, 1)
  expect(tab.send).toHaveBeenCalledOnce()
  expect(recording.ack).toHaveBeenCalledWith(1)
})
