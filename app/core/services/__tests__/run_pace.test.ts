import { describe, expect, it } from "vitest"
import type { RunOverviewMark } from "@shared/types/RunOverviewMark"
import { RunOverviewPaceSchema } from "@shared/zod-schemas/RunOverviewPaceSchema"
import type { PassingRunRow } from "../../repositories"
import {
  computeRunPace,
  RUN_OVERVIEW_PACE_FLAKY_FLIPS,
  RUN_OVERVIEW_PACE_MIN_PASSES,
  RUN_OVERVIEW_PACE_RECENT_RUNS,
  RUN_OVERVIEW_PACE_SLOWER_MIN_DELTA_MS,
  RUN_OVERVIEW_PACE_SLOWER_RATIO,
  RUN_OVERVIEW_PACE_WINDOW_MS,
} from "../run_pace"

const NOW = new Date(Date.UTC(2026, 11, 15, 14, 30))
const minutesAgo = (n: number): string => new Date(NOW.getTime() - n * 60_000).toISOString()

function passing(durations: readonly number[], options: { readonly environmentId?: string | null; readonly minutes?: readonly number[] } = {}): PassingRunRow[] {
  const environmentId = options.environmentId === undefined ? "staging" : options.environmentId
  return durations.map((durationMs, index) => ({
    workflowId: "wf",
    environmentId,
    at: minutesAgo(options.minutes?.[index] ?? durations.length - index),
    durationMs,
  }))
}

function mark(status: RunOverviewMark["status"], at: string, extra: Partial<RunOverviewMark> = {}): RunOverviewMark {
  return {
    runId: status === "skipped" ? null : `run-${at}`,
    projectRunId: null,
    status,
    trigger: "manual",
    at,
    durationMs: status === "skipped" ? null : 100,
    environmentId: "staging",
    startedBy: { kind: "user" },
    failureMessage: null,
    workflowRev: 1,
    iterationCount: 1,
    ...extra,
  }
}

function pace(
  marks: readonly RunOverviewMark[],
  passes: readonly PassingRunRow[],
  environmentId: string | null = "staging",
) {
  return computeRunPace({ marks, passing: passes, environmentId, now: NOW })
}

// 9 baseline passes keep the window median at the baseline; the 5 slowest are newest.
function baseline(slowDurations: readonly number[]) {
  return [
    ...passing(Array.from({ length: 9 }, () => 200), { minutes: [108, 107, 106, 105, 104, 103, 102, 101, 100] }),
    ...passing(slowDurations, { minutes: [5, 4, 3, 2, 1] }),
  ]
}

describe("computeRunPace — thresholds and usual/recent", () => {
  it("keeps the named thresholds", () => {
    expect(RUN_OVERVIEW_PACE_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000)
    expect(RUN_OVERVIEW_PACE_MIN_PASSES).toBe(3)
    expect(RUN_OVERVIEW_PACE_RECENT_RUNS).toBe(5)
    expect(RUN_OVERVIEW_PACE_SLOWER_RATIO).toBe(1.3)
    expect(RUN_OVERVIEW_PACE_SLOWER_MIN_DELTA_MS).toBe(50)
    expect(RUN_OVERVIEW_PACE_FLAKY_FLIPS).toBe(3)
  })

  it("reports nothing for a workflow that never passed and never ran", () => {
    expect(pace([], [])).toEqual({
      usualMs: null,
      recentMs: null,
      slower: false,
      slowerSince: null,
      failingSince: null,
      flips: 0,
      flaky: false,
    })
  })

  it("leaves usualMs null with fewer than three passes in the window, while recentMs still reads them", () => {
    const result = pace([], passing([100, 200]))
    expect(result.usualMs).toBeNull()
    expect(result.recentMs).toBe(150)
    expect(result.slower).toBe(false)

    const three = pace([], passing([100, 200, 300]))
    expect(three.usualMs).toBe(200)
    expect(three.recentMs).toBe(200)
  })

  it("measures usualMs over the last 7 days, same environment, including the exact boundary", () => {
    const boundary = new Date(NOW.getTime() - RUN_OVERVIEW_PACE_WINDOW_MS).toISOString()
    const justOutside = new Date(NOW.getTime() - RUN_OVERVIEW_PACE_WINDOW_MS - 1).toISOString()
    const future = new Date(NOW.getTime() + 60_000).toISOString()
    const passes: PassingRunRow[] = [
      { workflowId: "wf", environmentId: "staging", at: justOutside, durationMs: 50 },
      { workflowId: "wf", environmentId: "staging", at: boundary, durationMs: 100 },
      { workflowId: "wf", environmentId: "dev", at: minutesAgo(30), durationMs: 9000 },
      { workflowId: "wf", environmentId: "staging", at: minutesAgo(20), durationMs: 200 },
      { workflowId: "wf", environmentId: "staging", at: minutesAgo(10), durationMs: 300 },
      { workflowId: "wf", environmentId: "staging", at: future, durationMs: 400 },
    ]
    const result = pace([], passes)
    // Window passes: 100, 200, 300 (the dev run, the run 1ms too old and the future run are out).
    expect(result.usualMs).toBe(200)
    // recent is the last 5 in the environment, regardless of the window.
    expect(result.recentMs).toBe(200)
  })

  it("uses the last 5 passing runs' median for recentMs and the window median for usualMs", () => {
    const result = pace([], passing([10, 20, 30, 40, 50, 60, 70]))
    expect(result.usualMs).toBe(40)
    expect(result.recentMs).toBe(50)
  })

  it("filters to the selected environment, or to the latest run's environment for all environments", () => {
    const staging = passing([100, 200, 300], { environmentId: "staging", minutes: [3, 2, 1] })
    const dev = passing([800, 900, 1000], { environmentId: "dev", minutes: [3, 2, 1] })
    const passes = [...staging, ...dev]
    const marks = [
      mark("completed", minutesAgo(3), { environmentId: "staging" }),
      mark("completed", minutesAgo(1), { environmentId: "dev" }),
    ]

    const selected = pace(marks, passes, "staging")
    expect(selected).toMatchObject({ usualMs: 200, recentMs: 200 })

    const all = pace(marks, passes, null)
    expect(all).toMatchObject({ usualMs: 900, recentMs: 900 })

    // A skipped mark is a project run, not the workflow's latest run.
    const withSkip = [...marks, mark("skipped", minutesAgo(0), { environmentId: "staging" })]
    expect(pace(withSkip, passes, null)).toMatchObject({ usualMs: 900, recentMs: 900 })

    const noEnv = passing([400, 400, 400], { environmentId: null, minutes: [3, 2, 1] })
    const noEnvMarks = [mark("completed", minutesAgo(1), { environmentId: null })]
    expect(pace(noEnvMarks, [...passes, ...noEnv], null)).toMatchObject({ usualMs: 400, recentMs: 400 })
  })
})

describe("computeRunPace — slower and slowerSince", () => {
  it("flags slower at exactly 1.3× and at exactly 50 ms slower", () => {
    const exactRatio = pace([], baseline([260, 260, 260, 260, 260]))
    expect(exactRatio.usualMs).toBe(200)
    expect(exactRatio.recentMs).toBe(260)
    expect(exactRatio.slower).toBe(true)
    expect(exactRatio.slowerSince).toBe(minutesAgo(5))

    // 1.3× exactly, but only 30 ms slower.
    const tooSmallDelta = pace(
      [],
      [
        ...passing(Array.from({ length: 9 }, () => 100), { minutes: [108, 107, 106, 105, 104, 103, 102, 101, 100] }),
        ...passing([130, 130, 130, 130, 130], { minutes: [5, 4, 3, 2, 1] }),
      ],
    )
    expect(tooSmallDelta.usualMs).toBe(100)
    expect(tooSmallDelta.recentMs).toBe(130)
    expect(tooSmallDelta.slower).toBe(false)
    expect(tooSmallDelta.slowerSince).toBeNull()

    // 50 ms slower exactly, ratio above 1.3.
    const exactDelta = pace(
      [],
      [
        ...passing(Array.from({ length: 9 }, () => 100), { minutes: [108, 107, 106, 105, 104, 103, 102, 101, 100] }),
        ...passing([150, 150, 150, 150, 150], { minutes: [5, 4, 3, 2, 1] }),
      ],
    )
    expect(exactDelta.slower).toBe(true)
  })

  it("is not slower just below 1.3×, or when there are too few passes for a usual", () => {
    const below = pace([], baseline([259, 259, 259, 259, 259]))
    expect(below.slower).toBe(false)
    expect(below.slowerSince).toBeNull()

    // Only two passes in the 7-day window (older passes are still in recent's last 5).
    const tooFew = pace([], [
      ...passing([900, 900, 900, 900, 900], { minutes: [10_100, 10_099, 10_098, 10_097, 10_096] }),
      ...passing([100, 100], { minutes: [10, 9] }),
    ])
    expect(tooFew.usualMs).toBeNull()
    expect(tooFew.recentMs).toBe(900)
    expect(tooFew.slower).toBe(false)
  })

  it("finds the first run of the current slow stretch and stops at a fast pass", () => {
    const passes = [
      ...passing(Array.from({ length: 10 }, () => 100), { minutes: [200, 199, 198, 197, 196, 195, 194, 193, 192, 191] }),
      ...passing([200], { minutes: [180] }),
      ...passing([200], { minutes: [170] }),
      ...passing([100], { minutes: [160] }),
      ...passing([200], { minutes: [150] }),
      ...passing([200], { minutes: [140] }),
      ...passing([200], { minutes: [130] }),
    ]
    const result = pace([], passes)
    expect(result.usualMs).toBe(100)
    expect(result.recentMs).toBe(200)
    expect(result.slower).toBe(true)
    // Newest three passes are slow; the fast pass before them ends the stretch.
    expect(result.slowerSince).toBe(minutesAgo(150))
  })

  it("returns null slowerSince when slower is true but the newest pass is fast", () => {
    const passes = [
      ...passing(Array.from({ length: 10 }, () => 100), { minutes: [200, 199, 198, 197, 196, 195, 194, 193, 192, 191] }),
      ...passing([200], { minutes: [150] }),
      ...passing([200], { minutes: [140] }),
      ...passing([200], { minutes: [130] }),
      ...passing([100], { minutes: [120] }),
      ...passing([100], { minutes: [110] }),
    ]
    const result = pace([], passes)
    expect(result.recentMs).toBe(200)
    expect(result.slower).toBe(true)
    expect(result.slowerSince).toBeNull()
  })

  it("counts a run at exactly 1.3× usual as part of the slow stretch", () => {
    const passes = [
      ...passing(Array.from({ length: 10 }, () => 100), { minutes: [200, 199, 198, 197, 196, 195, 194, 193, 192, 191] }),
      ...passing([200, 200, 200, 200], { minutes: [40, 30, 20, 10] }),
      ...passing([130], { minutes: [5] }),
    ]
    const result = pace([], passes)
    expect(result.slower).toBe(true)
    expect(result.slowerSince).toBe(minutesAgo(40))
  })
})

describe("computeRunPace — failingSince and flips", () => {
  it("reports the first failure of the latest unbroken failure run, ignoring running, pending and skipped marks", () => {
    const marks = [
      mark("completed", minutesAgo(50)),
      mark("failed", minutesAgo(40)),
      mark("skipped", minutesAgo(35)),
      mark("failed", minutesAgo(30)),
      mark("running", minutesAgo(20)),
      mark("pending", minutesAgo(10)),
    ]
    expect(pace(marks, []).failingSince).toBe(minutesAgo(40))

    const newestRunning = [...marks, mark("running", minutesAgo(1))]
    expect(pace(newestRunning, []).failingSince).toBe(minutesAgo(40))
  })

  it("leaves failingSince null when the latest finished run passed, or nothing finished", () => {
    expect(pace([mark("failed", minutesAgo(30)), mark("completed", minutesAgo(10))], []).failingSince).toBeNull()
    expect(pace([mark("running", minutesAgo(10))], []).failingSince).toBeNull()
    expect(pace([], []).failingSince).toBeNull()
    expect(
      pace([mark("failed", minutesAgo(30)), mark("cancelled", minutesAgo(10)), mark("running", minutesAgo(1))], []).failingSince,
    ).toBeNull()
  })

  it("breaks a failure streak at a pass or cancelled run", () => {
    const withPass = [
      mark("failed", minutesAgo(50)),
      mark("completed", minutesAgo(40)),
      mark("failed", minutesAgo(30)),
      mark("failed", minutesAgo(20)),
    ]
    expect(pace(withPass, []).failingSince).toBe(minutesAgo(30))

    const withCancelled = [
      mark("failed", minutesAgo(50)),
      mark("cancelled", minutesAgo(40)),
      mark("failed", minutesAgo(30)),
    ]
    expect(pace(withCancelled, []).failingSince).toBe(minutesAgo(30))
  })

  it("counts pass↔fail flips across finished marks only, and flags flaky at three", () => {
    const two = [mark("completed", minutesAgo(4)), mark("failed", minutesAgo(3)), mark("completed", minutesAgo(2))]
    expect(pace(two, [])).toMatchObject({ flips: 2, flaky: false })

    const three = [...two, mark("failed", minutesAgo(1))]
    const withNoise = [
      mark("completed", minutesAgo(6)),
      mark("running", minutesAgo(5)),
      mark("failed", minutesAgo(4)),
      mark("skipped", minutesAgo(3)),
      mark("completed", minutesAgo(2)),
      mark("cancelled", minutesAgo(1.5)),
      mark("failed", minutesAgo(1)),
    ]
    expect(pace(three, [])).toMatchObject({ flips: 3, flaky: true })
    expect(pace(withNoise, [])).toMatchObject({ flips: 3, flaky: true })
    expect(pace([mark("completed", minutesAgo(2)), mark("completed", minutesAgo(1))], [])).toMatchObject({ flips: 0, flaky: false })
  })

  it("only counts flips within the last 30 marks", () => {
    const oldFlips = [mark("failed", minutesAgo(90)), mark("completed", minutesAgo(80))]
    const recentPasses = Array.from({ length: 30 }, (_, index) => mark("completed", minutesAgo(70 - index)))
    expect(pace([...oldFlips, ...recentPasses], [])).toMatchObject({ flips: 0, flaky: false })
  })

  it("produces a schema-valid pace object", () => {
    const result = pace([mark("failed", minutesAgo(1))], baseline([260, 260, 260, 260, 260]))
    expect(RunOverviewPaceSchema.safeParse(result).success).toBe(true)
  })
})
