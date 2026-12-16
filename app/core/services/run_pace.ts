import type { RunOverviewMark } from "@shared/types/RunOverviewMark"
import type { RunOverviewPace } from "@shared/types/RunOverviewPace"
import type { PassingRunRow } from "../repositories"

/** The most marks one strip holds: the Home page's last 30 runs. */
export const RUN_OVERVIEW_MAX_RUNS = 30

/** How far back a workflow's usual duration is measured: the last 7 days. */
export const RUN_OVERVIEW_PACE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Fewer passing runs than this in the window leaves `usualMs` null. */
export const RUN_OVERVIEW_PACE_MIN_PASSES = 3

/** Passing runs whose median is `recentMs`. */
export const RUN_OVERVIEW_PACE_RECENT_RUNS = 5

/** `recentMs` must be at least this multiple of `usualMs` to be slower. */
export const RUN_OVERVIEW_PACE_SLOWER_RATIO = 1.3

/** ... and at least this many milliseconds slower. */
export const RUN_OVERVIEW_PACE_SLOWER_MIN_DELTA_MS = 50

/** Pass↔fail changes in the marks at which a workflow is flaky. */
export const RUN_OVERVIEW_PACE_FLAKY_FLIPS = 3

export interface RunPaceInput {
  /** The workflow's marks, oldest first, skipped marks included. */
  readonly marks: readonly RunOverviewMark[]
  /** Passing run groups of this workflow (all environments; filtered here). */
  readonly passing: readonly PassingRunRow[]
  /** The overview's selected environment; null covers all, so the latest run's environment is used. */
  readonly environmentId: string | null
  /** The clock the 7-day window is measured from. */
  readonly now: Date
}

/** One passing duration sample, timed by when its run started. */
export interface DurationPaceSample {
  readonly at: string
  readonly durationMs: number
}

export interface DurationPace {
  readonly usualMs: number | null
  readonly recentMs: number | null
  readonly slower: boolean
  readonly slowerSince: string | null
}

/**
 * The shared usual/recent/slower rule over one environment's passing
 * durations. Samples may be unordered; older-than-window samples still count
 * toward the recent median, as a workflow's pace does.
 */
export function computeDurationPace(samples: readonly DurationPaceSample[], now: Date): DurationPace {
  const sorted = [...samples].sort((left, right) => left.at.localeCompare(right.at))
  const nowMs = now.getTime()
  const sinceMs = nowMs - RUN_OVERVIEW_PACE_WINDOW_MS
  const windowPasses = sorted.filter((sample) => {
    const at = Date.parse(sample.at)
    return at >= sinceMs && at <= nowMs
  })
  const usualMs = windowPasses.length >= RUN_OVERVIEW_PACE_MIN_PASSES ? median(windowPasses.map((sample) => sample.durationMs)) : null

  const recentPasses = sorted.slice(-RUN_OVERVIEW_PACE_RECENT_RUNS)
  const recentMs = recentPasses.length === 0 ? null : median(recentPasses.map((sample) => sample.durationMs))
  const slower = isSlowerPace(recentMs, usualMs)

  let slowerSince: string | null = null
  if (slower && usualMs !== null) {
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      const sample = sorted[index]
      if (sample === undefined || !atLeastSlowerRatio(sample.durationMs, usualMs)) break
      slowerSince = sample.at
    }
  }
  return { usualMs, recentMs, slower, slowerSince }
}

/** The one slower verdict: at least 1.3× usual and at least 50 ms slower. */
function isSlowerPace(recentMs: number | null, usualMs: number | null): boolean {
  return (
    usualMs !== null &&
    recentMs !== null &&
    atLeastSlowerRatio(recentMs, usualMs) &&
    recentMs - usualMs >= RUN_OVERVIEW_PACE_SLOWER_MIN_DELTA_MS
  )
}

/**
 * A workflow's pace from its passing runs and its recent marks: the usual
 * duration, the recent one, whether it is slower, and since when it has been
 * slower or failing. Pure, so every rule is testable without a database.
 */
export function computeRunPace(input: RunPaceInput): RunOverviewPace {
  const { marks, environmentId, now } = input
  const targetEnvironmentId = environmentId ?? latestRunEnvironment(marks)
  const passes = input.passing.filter((run) => run.environmentId === targetEnvironmentId)
  const { usualMs, recentMs, slower, slowerSince } = computeDurationPace(passes, now)

  const recentMarks = marks.slice(-RUN_OVERVIEW_MAX_RUNS)
  const failingSince = failingSinceOf(marks)
  const flips = flipsOf(recentMarks)

  return {
    usualMs,
    recentMs,
    slower,
    slowerSince,
    failingSince,
    flips,
    flaky: flips >= RUN_OVERVIEW_PACE_FLAKY_FLIPS,
  }
}

/** The environment of the workflow's newest run; skipped marks are project runs, not its own. */
export function latestRunEnvironment(marks: readonly RunOverviewMark[]): string | null {
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index]
    if (mark !== undefined && mark.status !== "skipped" && mark.runId !== null) return mark.environmentId
  }
  return null
}

function failingSinceOf(marks: readonly RunOverviewMark[]): string | null {
  let latestFinished: RunOverviewMark | undefined
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index]
    if (mark === undefined || isInProgressOrSkipped(mark)) continue
    latestFinished = mark
    break
  }
  if (latestFinished?.status !== "failed") return null

  let failingSince: string | null = null
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index]
    if (mark === undefined || isInProgressOrSkipped(mark)) continue
    if (mark.status !== "failed") break
    failingSince = mark.at
  }
  return failingSince
}

function flipsOf(marks: readonly RunOverviewMark[]): number {
  let flips = 0
  let previous: "completed" | "failed" | null = null
  for (const mark of marks) {
    if (mark.status !== "completed" && mark.status !== "failed") continue
    if (previous !== null && previous !== mark.status) flips += 1
    previous = mark.status
  }
  return flips
}

function isInProgressOrSkipped(mark: RunOverviewMark): boolean {
  return mark.status === "pending" || mark.status === "running" || mark.status === "skipped"
}

/** Compare without floating-point drift at the exact ratio (200 × 1.3 = 260). */
function atLeastSlowerRatio(durationMs: number, usualMs: number): boolean {
  return durationMs * 10 >= usualMs * (RUN_OVERVIEW_PACE_SLOWER_RATIO * 10)
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}
