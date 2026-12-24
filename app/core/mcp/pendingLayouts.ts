import { getLogger } from "../logging/logger"
import type { WorkflowWriteSource } from "../repositories/WorkflowRevisionRepository"

/** How long after an agent's last write APIWeave arranges a workflow the agent did not. */
export const PENDING_LAYOUT_MS = 2 * 60 * 1000

interface Mark {
  /** The revision of the last write that changed steps, edges or grouping. */
  readonly rev: number
  readonly source: WorkflowWriteSource
  timer: ReturnType<typeof setTimeout>
}

/**
 * Workflows an agent changed and has not arranged yet. Arranging is mandatory
 * for agents, so a forgotten `workflows_layout` is applied here. In memory: the
 * app flushes what is left before it closes its database.
 */
export class PendingLayouts {
  private readonly marks = new Map<string, Mark>()

  public constructor(private readonly arrange: (workflowId: string, source: WorkflowWriteSource) => void) {}

  public mark(workflowId: string, rev: number, source: WorkflowWriteSource): void {
    this.clear(workflowId)
    this.marks.set(workflowId, { rev, source, timer: this.wait(workflowId) })
  }

  /** Another agent write that left nothing new to arrange: the wait starts again. */
  public touch(workflowId: string): void {
    const mark = this.marks.get(workflowId)
    if (mark === undefined) return
    clearTimeout(mark.timer)
    mark.timer = this.wait(workflowId)
  }

  public has(workflowId: string): boolean {
    return this.marks.has(workflowId)
  }

  /** Whether the write that produced `rev` is the one that left the layout pending. */
  public markedAt(workflowId: string, rev: number): boolean {
    return this.marks.get(workflowId)?.rev === rev
  }

  public clear(workflowId: string): void {
    clearTimeout(this.marks.get(workflowId)?.timer)
    this.marks.delete(workflowId)
  }

  /** Arrange everything still pending, or what `only` picks of it, now. Never throws: it runs while quitting. */
  public flush(only: (workflowId: string) => boolean = () => true): void {
    for (const workflowId of [...this.marks.keys()].filter(only)) this.apply(workflowId)
  }

  private wait(workflowId: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.apply(workflowId), PENDING_LAYOUT_MS)
    // A pending layout never keeps the CLI or a test harness running.
    timer.unref?.()
    return timer
  }

  private apply(workflowId: string): void {
    const mark = this.marks.get(workflowId)
    if (mark === undefined) return
    this.clear(workflowId)
    try {
      this.arrange(workflowId, mark.source)
    } catch (error) {
      getLogger("mcp").error(`pending layout of workflow ${workflowId} failed`, error)
    }
  }
}
