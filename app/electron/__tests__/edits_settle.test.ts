import { describe, expect, it } from "vitest"
import { withEditsSettled, type EditsSettleTarget } from "../edits_settle"

/** A window that records what it is told, and answers only when the test does. */
function fakeWindow(alive = true) {
  const listeners = new Set<(requestId: number, saved: boolean) => void>()
  const log: string[] = []
  let asked = 0
  const target: EditsSettleTarget = {
    alive: () => alive,
    request: (requestId, workspaceId) => {
      asked = requestId
      log.push(`asked ${workspaceId}`)
    },
    listen: (reply) => {
      listeners.add(reply)
      return () => void listeners.delete(reply)
    },
    ended: (workspaceId) => void log.push(`ended ${workspaceId}`),
  }
  const answer = (saved: boolean, requestId = asked): void => listeners.forEach((reply) => reply(requestId, saved))
  return { target, log, answer, listening: () => listeners.size }
}

describe("withEditsSettled", () => {
  it("runs the work on the answer to its own request, and ends the hold once, after the work", async () => {
    const window = fakeWindow()
    const done = withEditsSettled(window.target, "ws", async (saved) => void window.log.push(`worked ${saved}`))

    // An answer to another request is not this one's.
    window.answer(false, -1)
    window.answer(true)
    await done

    expect(window.log).toEqual(["asked ws", "worked true", "ended ws"])
    expect(window.listening()).toBe(0)
  })

  it("ends the hold when the work fails or the window does not answer, and asks nobody when there is none", async () => {
    const failing = fakeWindow()
    const failed = withEditsSettled(failing.target, "ws", async () => Promise.reject(new Error("refused")))
    failing.answer(true)
    await expect(failed).rejects.toThrow("refused")
    expect(failing.log).toEqual(["asked ws", "ended ws"])

    const silent = fakeWindow()
    await expect(withEditsSettled(silent.target, "ws", async (saved) => saved, 10)).resolves.toBe(false)
    expect(silent.log).toEqual(["asked ws", "ended ws"])
    expect(silent.listening()).toBe(0)

    const none = fakeWindow(false)
    await expect(withEditsSettled(none.target, "ws", async (saved) => saved)).resolves.toBe(true)
    expect(none.log).toEqual([])
  })
})