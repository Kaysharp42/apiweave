import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"

/** How long the window stays quiet about one workflow's (or project's) refused agent runs after it was shown one. */
export const RUN_INPUTS_NOTICE_COOLDOWN_MS = 30_000

/**
 * Whether an agent's refused run is worth raising the window for.
 *
 * The window holds one missing-inputs dialog, and a new refusal replaces what
 * it shows rather than stacking a second one. What this decides is whether to
 * flash the window and put the dialog up at all: once per workflow (or
 * project) per cooldown, so an agent retrying in a loop raises it once and
 * then again only after the cooldown — the agent itself is told every time.
 * In memory: the cooldown is shorter than any restart.
 */
export class RunInputsNoticeThrottle {
  private readonly shownAt = new Map<string, number>()

  constructor(
    private readonly cooldownMs: number = RUN_INPUTS_NOTICE_COOLDOWN_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** True — and the cooldown restarts — when this refusal should be shown; false while its target is cooling down. */
  admit(refusal: RunInputsRefusal): boolean {
    const at = this.now()
    // Expired entries go first, so the map holds only targets still cooling down.
    for (const [key, shown] of this.shownAt) if (at - shown >= this.cooldownMs) this.shownAt.delete(key)
    const key = noticeKey(refusal)
    if (this.shownAt.has(key)) return false
    this.shownAt.set(key, at)
    return true
  }
}

/**
 * What a refusal is about: the workflow, or the project by name (a refusal
 * carries no project id). Every check of one refusal is in one workspace.
 */
function noticeKey(refusal: RunInputsRefusal): string {
  // A refusal holds at least one check (`RunInputsRefusalSchema`).
  const first = refusal.checks[0]!
  return refusal.target.kind === "workflow"
    ? `workflow:${first.workspaceId}:${first.workflowId}`
    : `project:${first.workspaceId}:${refusal.target.name}`
}
