import { describe, expect, it } from "vitest"
import type { RunResult } from "@shared/types/RunResult"
import type { RunTerminalStatus } from "@shared/types/RunProgressEvent"
import { startLoadRun, type LoadScheduler } from "../load"
import type { EnqueueRequest } from "../scheduler"
import { parseThreshold } from "../thresholds"

interface FakeOptions {
  readonly delayFor?: (index: number) => number
  readonly outcomeFor?: (index: number) => RunTerminalStatus
  readonly rejectIndexes?: ReadonlySet<number>
  readonly pruneThrows?: boolean
}

/** A scheduler whose runs take `delayMs` (or `delayFor(index)`) and report one http node of that duration. */
function fakeScheduler(delayMs: number, failIndexes: ReadonlySet<number> = new Set(), options: FakeOptions = {}) {
  const state = {
    inFlight: 0,
    peak: 0,
    enqueued: [] as EnqueueRequest[],
    cleared: [] as string[],
    cap: 0,
    events: [] as string[],
    prunedWorkflows: [] as string[],
  }
  const outcomes = new Map<string, Promise<RunTerminalStatus>>()
  const scheduler: LoadScheduler = {
    enqueue: (request) => {
      const runId = `run${state.enqueued.length}`
      const index = state.enqueued.length
      state.enqueued.push(request)
      state.events.push(`enqueue:${index}`)
      state.inFlight += 1
      state.peak = Math.max(state.peak, state.inFlight)
      outcomes.set(
        runId,
        new Promise((resolve, reject) =>
          setTimeout(() => {
            state.inFlight -= 1
            if (options.rejectIndexes?.has(index)) reject(new Error("x"))
            else resolve(options.outcomeFor?.(index) ?? (failIndexes.has(index) ? "failed" : "completed"))
          }, options.delayFor?.(index) ?? delayMs),
        ),
      )
      return runId
    },
    whenFinished: (runId) => outcomes.get(runId)!,
    resultsOf: (runId): readonly RunResult[] => {
      const index = Number(runId.slice(3))
      const failed = failIndexes.has(index)
      return [{ nodeId: "http", status: failed ? "failed" : "passed", duration: delayMs, request: null, response: null, error: failed ? `failure ${index}` : null }]
    },
    clearIterationResults: (runId) => {
      state.events.push(`clear:${runId}`)
      state.cleared.push(runId)
    },
    ensureConcurrency: (count) => {
      state.cap = count
    },
    hasBrowserSteps: (workflowId) => workflowId === "browser-flow",
    pruneHistory: (workflowId) => {
      state.events.push("prune")
      state.prunedWorkflows.push(workflowId)
      if (options.pruneThrows) throw new Error("db closed")
    },
  }
  return { scheduler, state }
}

const pruneIndexes = (events: readonly string[]): number[] => events.flatMap((e, i) => (e === "prune" ? [i] : []))
const lastIndex = (events: readonly string[], prefix: string): number => events.findLastIndex((e) => e.startsWith(prefix))

const info = new Map([["http", { label: "GET /x", type: "http-request" }]])

describe("startLoadRun", () => {
  it("keeps `concurrency` iterations in flight, cycles data rows and clears every iteration's results", async () => {
    const { scheduler, state } = fakeScheduler(20)
    const handle = startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{ n: 1 }, { n: 2 }], { iterations: 7, concurrency: 3 }, [], info)
    const result = await handle.done

    expect(state.cap).toBe(3)
    expect(state.peak).toBe(3)
    expect(state.enqueued.map((request) => request.data)).toEqual([{ n: 1 }, { n: 2 }, { n: 1 }, { n: 2 }, { n: 1 }, { n: 2 }, { n: 1 }])
    expect(state.enqueued[0]!.iteration).toMatchObject({ index: 1, count: 7 })
    expect(state.cleared).toHaveLength(7)
    expect(result).toMatchObject({ status: "completed", iterationCount: 7 })
    expect(result.nodeStats[0]).toMatchObject({ nodeId: "http", label: "GET /x", count: 7, errorCount: 0 })
  })

  it("retains the first failure per node and fails the run", async () => {
    const { scheduler } = fakeScheduler(5, new Set([2, 4]))
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 6, concurrency: 2 }, [], info).done

    expect(result.status).toBe("failed")
    expect(result.nodeStats[0]).toMatchObject({ count: 6, errorCount: 2 })
    expect([...result.firstFailures.values()].map((failure) => failure.error)).toEqual(["failure 2"])
  })

  it("stops launching after the duration and finishes what is in flight", async () => {
    const { scheduler, state } = fakeScheduler(30)
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 10_000, concurrency: 2, durationMs: 150 }, [], info).done

    expect(result.iterationCount).toBe(state.enqueued.length)
    expect(result.iterationCount).toBeGreaterThan(2)
    expect(result.iterationCount).toBeLessThan(40)
    expect(state.inFlight).toBe(0)
  })

  it("ramps concurrency up instead of starting everything at once", async () => {
    const { scheduler, state } = fakeScheduler(400)
    const handle = startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 4, concurrency: 4, rampUpMs: 400 }, [], info)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(state.enqueued.length).toBeLessThan(4)
    await handle.done
    expect(state.enqueued).toHaveLength(4)
  })

  it("fails the run when a threshold is breached", async () => {
    const { scheduler } = fakeScheduler(10)
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 3, concurrency: 1 }, [parseThreshold("p95<1")], info).done

    expect(result.status).toBe("failed")
    expect(result.breaches).toHaveLength(1)
  })

  it.each([
    [{ iterations: 0, concurrency: 1 }],
    [{ iterations: 1, concurrency: 0 }],
    [{ iterations: 1_000_000, concurrency: 1 }],
  ])("rejects bad options %j", (options) => {
    expect(() => startLoadRun(fakeScheduler(1).scheduler, { workspaceId: "w", workflowId: "f" }, [{}], options, [], info)).toThrow(/load run needs/)
  })

  it("refuses a workflow with browser steps before launching anything", () => {
    const { scheduler, state } = fakeScheduler(1)
    expect(() =>
      startLoadRun(scheduler, { workspaceId: "w", workflowId: "browser-flow" }, [{}], { iterations: 2, concurrency: 2 }, [], info),
    ).toThrow(/browser steps/)
    expect(state.enqueued).toHaveLength(0)
  })

  it("L1: prunes once on entry before any clear and once after the last iteration settles", async () => {
    const { scheduler, state } = fakeScheduler(20)
    const handle = startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 7, concurrency: 3 }, [], info)
    expect(state.events[0]).toBe("enqueue:0")
    const firstPrune = state.events.indexOf("prune")
    expect(firstPrune).toBeGreaterThan(0)
    expect(state.events.slice(0, firstPrune).some((e) => e.startsWith("clear:"))).toBe(false)
    const result = await handle.done
    expect(result.status).toBe("completed")
    const prunes = pruneIndexes(state.events)
    expect(prunes).toHaveLength(2)
    expect(prunes[1]).toBeGreaterThan(lastIndex(state.events, "clear:"))
    expect(state.cleared).toHaveLength(7)
  })

  it("L2: marks every iteration as a load iteration with a shared group", () => {
    const { scheduler, state } = fakeScheduler(20)
    const handle = startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 7, concurrency: 3 }, [], info)
    state.enqueued.forEach((request, i) => {
      expect(request.iteration).toEqual({ groupId: handle.groupId, index: i + 1, count: 7, load: true })
    })
  })

  it("L3: prunes after the last clear regardless of finish order and keeps stats identical", async () => {
    const fast = fakeScheduler(0, new Set(), { delayFor: (i) => 60 - i * 10 })
    const outOfOrder = await startLoadRun(fast.scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 6, concurrency: 6 }, [], info).done
    const prunes = pruneIndexes(fast.state.events)
    expect(prunes).toHaveLength(2)
    expect(prunes[1]).toBeGreaterThan(lastIndex(fast.state.events, "clear:"))
    expect(prunes[1]).toBeGreaterThan(lastIndex(fast.state.events, "enqueue:"))
    expect(fast.state.cleared[0]).toBe("run5")

    const slow = fakeScheduler(60)
    const inOrder = await startLoadRun(slow.scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 6, concurrency: 6 }, [], info).done
    const shape = (stats: typeof outOfOrder.nodeStats) => stats.map(({ nodeId, count, errorCount }) => ({ nodeId, count, errorCount }))
    expect(shape(outOfOrder.nodeStats)).toEqual(shape(inOrder.nodeStats))
    expect(outOfOrder.iterationCount).toBe(inOrder.iterationCount)
  })

  it("L4: stops launching on cancellation and prunes after the last clear", async () => {
    const { scheduler, state } = fakeScheduler(20, new Set(), { outcomeFor: (i) => (i === 2 ? "cancelled" : "completed") })
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 10, concurrency: 3 }, [], info).done
    expect(result.status).toBe("cancelled")
    expect(result.iterationCount).toBe(state.enqueued.length)
    expect(state.enqueued.length).toBeLessThan(10)
    const prunes = pruneIndexes(state.events)
    expect(prunes).toHaveLength(2)
    expect(prunes[1]).toBeGreaterThan(lastIndex(state.events, "clear:"))
  })

  it("L5: prunes twice when a duration stops launches at scale", async () => {
    const { scheduler, state } = fakeScheduler(30)
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 10_000, concurrency: 2, durationMs: 100 }, [], info).done
    expect(result.iterationCount).toBeLessThan(10_000)
    expect(pruneIndexes(state.events)).toHaveLength(2)
    expect(lastIndex(state.events, "prune")).toBeGreaterThan(lastIndex(state.events, "clear:"))
    expect(state.inFlight).toBe(0)
  })

  it("L6: prunes twice with ramp-up", async () => {
    const { scheduler, state } = fakeScheduler(100)
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 4, concurrency: 4, rampUpMs: 200 }, [], info).done
    expect(result.iterationCount).toBe(4)
    expect(pruneIndexes(state.events)).toHaveLength(2)
    expect(lastIndex(state.events, "prune")).toBeGreaterThan(lastIndex(state.events, "clear:"))
  })

  it("L7: retains first failures, breaches threshold and prunes twice on failures", async () => {
    const { scheduler, state } = fakeScheduler(5, new Set([2, 4]))
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 6, concurrency: 2 }, [parseThreshold("p95<1")], info).done
    expect(result.status).toBe("failed")
    expect(result.nodeStats[0]).toMatchObject({ count: 6, errorCount: 2 })
    expect([...result.firstFailures.values()].map((failure) => failure.error)).toEqual(["failure 2"])
    expect(result.breaches.length).toBeGreaterThanOrEqual(1)
    expect(pruneIndexes(state.events)).toHaveLength(2)
  })

  it("L8: a rejected whenFinished settles as failed and still prunes twice", async () => {
    const { scheduler, state } = fakeScheduler(5, new Set(), { rejectIndexes: new Set([1]) })
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 4, concurrency: 2 }, [], info).done
    expect(pruneIndexes(state.events)).toHaveLength(2)
    expect(state.cleared).toHaveLength(4)
    expect(result.iterationCount).toBe(4)
  })

  it("L9: a failing prune never rejects done or fails the run", async () => {
    const { scheduler, state } = fakeScheduler(5, new Set(), { pruneThrows: true })
    const result = await startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 5, concurrency: 2 }, [], info).done
    expect(result).toMatchObject({ status: "completed", iterationCount: 5 })
    expect(state.prunedWorkflows).toEqual(["f", "f"])
  })

  it("L10: two load runs on different workflows prune each workflow exactly twice", async () => {
    const { scheduler, state } = fakeScheduler(10)
    const first = startLoadRun(scheduler, { workspaceId: "w", workflowId: "f" }, [{}], { iterations: 3, concurrency: 2 }, [], info)
    const second = startLoadRun(scheduler, { workspaceId: "w", workflowId: "g" }, [{}], { iterations: 4, concurrency: 2 }, [], info)
    const [fResult, gResult] = await Promise.all([first.done, second.done])
    expect(fResult).toMatchObject({ status: "completed", iterationCount: 3 })
    expect(gResult).toMatchObject({ status: "completed", iterationCount: 4 })
    expect(state.prunedWorkflows.filter((workflowId) => workflowId === "f")).toHaveLength(2)
    expect(state.prunedWorkflows.filter((workflowId) => workflowId === "g")).toHaveLength(2)
  })
})
