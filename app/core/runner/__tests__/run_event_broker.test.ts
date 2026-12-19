import { describe, expect, it, vi } from "vitest"
import { RunEventBroker } from "../run_event_broker"
import type { RunEvent, RunProgressEvent } from "@shared/types/RunProgressEvent"

const node = (runId: string, nodeId: string): RunEvent => ({
  kind: "node.status",
  runId,
  nodeId,
  status: "passed",
  variables: {},
})

describe("RunEventBroker", () => {
  it("stamps a monotonic per-run sequence and timestamp", () => {
    let n = 0
    const broker = new RunEventBroker({ now: () => `t${++n}` })
    const seen: RunProgressEvent[] = []
    broker.subscribe((e) => seen.push(e))

    broker.publish("r1", { kind: "run.started", runId: "r1" })
    broker.publish("r1", node("r1", "a"))
    broker.publish("r2", { kind: "run.started", runId: "r2" })
    broker.publish("r1", node("r1", "b"))

    const r1 = seen.filter((e) => e.runId === "r1")
    expect(r1.map((e) => e.seq)).toEqual([1, 2, 3]) // sequence is per-run
    expect(seen.filter((e) => e.runId === "r2").map((e) => e.seq)).toEqual([1])
    expect(r1.every((e) => typeof e.ts === "string" && e.ts.length > 0)).toBe(true)
    expect(broker.getLatestSequence("r1")).toBe(3)
    expect(broker.getLatestSequence("unknown")).toBe(0)
  })

  it("delivers a terminal event exactly once (no double-finish)", () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const seen: RunProgressEvent[] = []
    broker.subscribe((e) => seen.push(e))

    broker.publish("r1", { kind: "run.finished", runId: "r1", status: "cancelled" })
    // A racing second terminal (e.g. shutdown after cancel) must be dropped.
    broker.publish("r1", { kind: "run.finished", runId: "r1", status: "interrupted" })

    const finished = seen.filter((e) => e.kind === "run.finished")
    expect(finished).toHaveLength(1)
    expect(finished[0]?.status).toBe("cancelled")
    expect(broker.isTerminal("r1")).toBe(true)
  })

  it("keeps sequencing monotonic across many events without retaining them", () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const seen: RunProgressEvent[] = []
    broker.subscribe((e) => seen.push(e))
    for (let i = 0; i < 1000; i++) broker.publish("r1", node("r1", `n${i}`))
    expect(seen.map((e) => e.seq)).toEqual(Array.from({ length: 1000 }, (_, i) => i + 1))
    expect(broker.getLatestSequence("r1")).toBe(1000)
    // The broker exposes no per-run event history: only the counter and terminal flag remain.
    expect("getReplay" in broker).toBe(false)
  })

  it("forgets the oldest run past the tracked-runs bound but keeps newer runs' state", () => {
    const broker = new RunEventBroker({ now: () => "t", maxTrackedRuns: 2 })
    broker.publish("r1", { kind: "run.finished", runId: "r1", status: "passed" })
    broker.publish("r2", node("r2", "a"))
    broker.publish("r3", node("r3", "a")) // evicts r1
    expect(broker.getLatestSequence("r1")).toBe(0)
    expect(broker.isTerminal("r1")).toBe(false)
    expect(broker.getLatestSequence("r2")).toBe(1)
    expect(broker.getLatestSequence("r3")).toBe(1)
  })

  it("delivers the event to a subscriber after seq is advanced (ordering)", () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const during: number[] = []
    broker.subscribe((e) => during.push(broker.getLatestSequence(e.runId) - e.seq))
    broker.publish("r1", node("r1", "a"))
    broker.publish("r1", node("r1", "b"))
    expect(during).toEqual([0, 0]) // a listener sees latestSequence already equal to its own event's seq
  })

  it("stops delivering after unsubscribe", () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const seen: RunProgressEvent[] = []
    const unsub = broker.subscribe((e) => seen.push(e))
    broker.publish("r1", node("r1", "a"))
    unsub()
    broker.publish("r1", node("r1", "b"))
    expect(seen).toHaveLength(1)
  })

  it("isolates a throwing subscriber from the others and from the run", () => {
    const broker = new RunEventBroker({ now: () => "t" })
    const good = vi.fn()
    broker.subscribe(() => {
      throw new Error("bad subscriber")
    })
    broker.subscribe(good)
    expect(() => broker.publish("r1", node("r1", "a"))).not.toThrow()
    expect(good).toHaveBeenCalledOnce()
  })
})
