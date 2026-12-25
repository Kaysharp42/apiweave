/**
 * Asking every open interface to save its unsaved canvas edits, kept free of
 * Electron so it can be tested: an agent is about to switch a workspace's
 * branch, and an edit still only on a canvas would be saved onto the other one.
 */
import { GIT_EDITS_SETTLE_ENDED_CHANNEL, GIT_EDITS_SETTLE_REQUEST_CHANNEL } from "../core/ipc/channels"
import type { InterfaceClient } from "../core/web"

const EDITS_SETTLE_TIMEOUT_MS = 5000

interface Question {
  readonly client: InterfaceClient
  readonly finish: (saved: boolean) => void
}

export class EditsSettler {
  private readonly questions = new Map<number, Question>()
  private asked = 0

  constructor(
    private readonly clients: () => readonly InterfaceClient[],
    private readonly timeoutMs: number = EDITS_SETTLE_TIMEOUT_MS,
  ) {}

  /**
   * Ask, run `work`, and then tell everyone asked that it is over. `saved` is
   * true when nothing is left unsaved anywhere. An interface holds its saves
   * from its answer until it is told.
   */
  async run<T>(workspaceId: string, work: (saved: boolean) => Promise<T>): Promise<T> {
    const clients = this.clients().filter((client) => client.isOpen())
    try {
      const answers = await Promise.all(clients.map((client) => this.ask(client, workspaceId)))
      return await work(answers.every(Boolean))
    } finally {
      for (const client of clients) {
        if (client.isOpen()) client.send(GIT_EDITS_SETTLE_ENDED_CHANNEL, workspaceId)
      }
    }
  }

  /** One interface's answer; anyone else's to the same question is ignored. */
  answer(client: InterfaceClient, requestId: unknown, saved: unknown): void {
    if (typeof requestId !== "number") return
    const question = this.questions.get(requestId)
    if (question?.client === client) question.finish(saved === true)
  }

  /** A tab that closed has nothing left to save. */
  closed(client: InterfaceClient): void {
    for (const question of [...this.questions.values()]) {
      if (question.client === client) question.finish(true)
    }
  }

  private ask(client: InterfaceClient, workspaceId: string): Promise<boolean> {
    const requestId = ++this.asked
    return new Promise((resolve) => {
      const finish = (saved: boolean): void => {
        clearTimeout(timer)
        this.questions.delete(requestId)
        resolve(saved)
      }
      // A silent window counts as unsaved. A silent tab is one the browser put
      // to sleep: it auto-saved long before that, and a tab forgotten in the
      // background must not keep every agent from switching.
      const timer = setTimeout(() => finish(client.kind === "tab"), this.timeoutMs)
      this.questions.set(requestId, { client, finish })
      client.send(GIT_EDITS_SETTLE_REQUEST_CHANNEL, { requestId, workspaceId })
    })
  }
}
