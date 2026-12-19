import type { RunEvent, RunProgressEvent } from "@shared/types/RunProgressEvent"
import { BoundedEventBroker, type TrackedState } from "../shared/bounded_event_broker"

export interface RunEventBrokerOptions {
  /** ISO clock — injected so tests are deterministic and the app shares its ClockProvider. */
  readonly now: () => string
  /** Bounded number of tracked runs; the oldest is evicted past this (memory backstop). */
  readonly maxTrackedRuns?: number
}

const DEFAULT_MAX_RUNS = 500

/**
 * Process-local run-event broker (Phase 6). Owned by the Electron composition
 * root, it sits between the {@link RunScheduler} and every subscriber (the
 * renderer's IPC progress channel and MCP resource subscriptions), so run
 * transitions are published exactly once and fanned out consistently.
 *
 * Responsibilities:
 * - Stamp each raw {@link RunEvent} with a monotonic per-run `seq` and a `ts`.
 * - Enforce exactly-once terminal semantics: a second `run.finished` for a run
 *   is dropped, so a cancel-then-fail race can't emit two terminal events.
 * - Track the authoritative latest sequence (so a resource read can report
 *   `latestSequence`). Events themselves are never retained: per run the broker
 *   holds a sequence counter and a terminal flag, nothing else.
 * - Fan out to global subscribers without letting one throwing listener break
 *   the run or the other subscribers.
 *
 * No raw payloads ever pass through here — events carry only the safe metadata
 * the scheduler already sanitized.
 */
export class RunEventBroker extends BoundedEventBroker<RunProgressEvent, TrackedState> {
  constructor(options: RunEventBrokerOptions) {
    super({
      now: options.now,
      maxTracked: options.maxTrackedRuns ?? DEFAULT_MAX_RUNS,
    })
  }

  /** Stamp and fan out one raw run transition. Terminal events are
   *  idempotent per run. Bad subscribers are isolated (never rethrow). */
  publish(runId: string, event: RunEvent): void {
    const state = this.ensure(runId, () => ({ seq: 0, terminal: false }))
    if (event.kind === "run.finished") {
      if (state.terminal) return // exactly-once terminal
      state.terminal = true
    }
    this.publishStamped(state, event)
  }
}
