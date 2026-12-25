import { describe, expect, it } from "vitest"
import { GIT_EDITS_SETTLE_ENDED_CHANNEL } from "../../core/ipc/channels"
import type { InterfaceClient } from "../../core/web"
import { EditsSettler } from "../edits_settle"

/** An interface that records what it is told, and answers only when the test does. */
function fake(kind: InterfaceClient["kind"], open = true) {
  const log: string[] = []
  let asked = 0
  const client: InterfaceClient = {
    kind,
    isOpen: () => open,
    send: (channel, payload) => {
      if (channel === GIT_EDITS_SETTLE_ENDED_CHANNEL) {
        log.push(`ended ${String(payload)}`)
        return
      }
      const { requestId, workspaceId } = payload as { requestId: number; workspaceId: string }
      asked = requestId
      log.push(`asked ${workspaceId}`)
    },
  }
  return { client, log, requestId: () => asked }
}

describe("EditsSettler", () => {
  it("waits for every open interface's own answer, and ends each hold after the work", async () => {
    const window = fake("window")
    const tab = fake("tab")
    const settler = new EditsSettler(() => [window.client, tab.client])
    const done = settler.run("ws", async (saved) => void window.log.push(`worked ${saved}`))

    settler.answer(window.client, window.requestId(), true)
    // One interface cannot answer for another.
    settler.answer(window.client, tab.requestId(), true)
    settler.answer(tab.client, tab.requestId(), false)
    await done

    expect(window.log).toEqual(["asked ws", "worked false", "ended ws"])
    expect(tab.log).toEqual(["asked ws", "ended ws"])
  })

  it("counts a silent window as unsaved, and a sleeping or closed tab as saved", async () => {
    const saved = async (value: boolean): Promise<boolean> => value
    const window = fake("window")
    await expect(new EditsSettler(() => [window.client], 10).run("ws", saved)).resolves.toBe(false)
    expect(window.log).toEqual(["asked ws", "ended ws"])

    const tab = fake("tab")
    await expect(new EditsSettler(() => [tab.client], 10).run("ws", saved)).resolves.toBe(true)
    const settler = new EditsSettler(() => [tab.client])
    const closing = settler.run("ws", saved)
    settler.closed(tab.client)
    await expect(closing).resolves.toBe(true)

    const none = fake("window", false)
    await expect(new EditsSettler(() => [none.client]).run("ws", saved)).resolves.toBe(true)
    expect(none.log).toEqual([])
  })

  it("ends the hold when the work fails", async () => {
    const window = fake("window")
    const settler = new EditsSettler(() => [window.client])
    const failed = settler.run("ws", async () => Promise.reject(new Error("refused")))
    settler.answer(window.client, window.requestId(), true)
    await expect(failed).rejects.toThrow("refused")
    expect(window.log).toEqual(["asked ws", "ended ws"])
  })
})
