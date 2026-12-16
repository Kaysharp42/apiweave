import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
import type { RunIteration } from "@shared/types/RunIteration"
import {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { NotFoundError } from "../../ipc/errors"
import { RunOverviewService } from "../run_overview_service"
import { ScopeResolver } from "../scope_resolver"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository
let collections: CollectionRepository
let projectRuns: ProjectRunRepository
let service: RunOverviewService

const NOW = new Date(Date.UTC(2026, 11, 15, 14, 30))
const minutesAgo = (n: number): string => new Date(NOW.getTime() - n * 60_000).toISOString()

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  projectRuns = new ProjectRunRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  service = new RunOverviewService({ runs, workflows, collections, projectRuns, environments, scopeResolver, now: () => NOW })
})

afterEach(() => db.close())

interface SeedRun {
  readonly at: string
  readonly environmentId?: string | null
  readonly status?: Run["status"]
  readonly duration?: number
  readonly workflowRev?: number | null
  readonly iteration?: RunIteration
}

function seedRun(workspaceId: string, workflowId: string, seed: SeedRun): string {
  const { runId } = runs.create({
    workspaceId,
    workflowId,
    selectedEnvironmentId: seed.environmentId ?? null,
    startedBy: { kind: "user" },
    ...(seed.workflowRev !== undefined ? { workflowRev: seed.workflowRev } : {}),
    ...(seed.iteration !== undefined ? { iteration: seed.iteration } : {}),
  })
  runs.update(runId, { status: seed.status ?? "completed", duration: seed.duration ?? 100 })
  const completed = new Date(Date.parse(seed.at) + (seed.duration ?? 100)).toISOString()
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [
    seed.at,
    seed.at,
    completed,
    runId,
  ])
  return runId
}

function seedSteps(runId: string, steps: readonly { readonly nodeId: string; readonly status: "passed" | "failed"; readonly duration: number }[]): void {
  for (const step of steps) {
    runs.upsertNodeResult(runId, { nodeId: step.nodeId, status: step.status, duration: step.duration })
  }
}

function seedWorkspace(slug: string) {
  const workspaceId = workspaces.create({ name: slug, slug }).workspaceId
  const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
  const dev = environments.create({ workspaceId, name: "dev", variables: {} }).environmentId
  return { workspaceId, staging, dev }
}

describe("RunOverviewService.workflowDetail — marks, environments and timings", () => {
  it("reuses overview marks and defaults, excludes skips from timed runs, and reports missing node results", async () => {
    const { workspaceId, staging, dev } = seedWorkspace("shop")
    const project = collections.create({ workspaceId, name: "Checkout" }).collectionId
    const workflowId = workflows.create({ workspaceId, name: "Create order", collectionId: project }).workflowId
    const otherWorkflowId = workflows.create({ workspaceId, name: "Health", collectionId: null }).workflowId

    const oldRun = seedRun(workspaceId, workflowId, { at: minutesAgo(120), environmentId: staging, workflowRev: 1 })
    seedSteps(oldRun, [
      { nodeId: "login", status: "passed", duration: 100 },
      { nodeId: "order", status: "passed", duration: 50 },
    ])
    const groupId = "group-1"
    seedRun(workspaceId, workflowId, {
      at: minutesAgo(60),
      environmentId: staging,
      workflowRev: 1,
      iteration: { groupId, index: 1, count: 3 },
    })
    const failedIteration = seedRun(workspaceId, workflowId, {
      at: minutesAgo(59),
      environmentId: staging,
      status: "failed",
      workflowRev: 1,
      iteration: { groupId, index: 2, count: 3 },
    })
    seedSteps(failedIteration, [{ nodeId: "order", status: "failed", duration: 80 }])
    seedRun(workspaceId, workflowId, {
      at: minutesAgo(58),
      environmentId: staging,
      workflowRev: 1,
      iteration: { groupId, index: 3, count: 3 },
    })
    const noResults = seedRun(workspaceId, workflowId, { at: minutesAgo(40), environmentId: staging, workflowRev: 1 })
    seedRun(workspaceId, workflowId, { at: minutesAgo(5), environmentId: dev, workflowRev: 1 })
    seedRun(workspaceId, otherWorkflowId, { at: minutesAgo(4), environmentId: staging, workflowRev: 1 })

    const projectRun = projectRuns.create({
      projectId: project,
      environmentId: staging,
      items: [
        {
          workflowId,
          workflowName: "Create order",
          continueOnFail: false,
          runId: null,
          status: "skipped",
          durationMs: null,
        },
      ],
    })
    projectRuns.update(projectRun.projectRunId, "failed", projectRun.items)
    db.kvStore.set("UPDATE project_runs SET startedAt = ?, finishedAt = ? WHERE id = ?", [
      minutesAgo(51),
      minutesAgo(50),
      projectRun.projectRunId,
    ])

    const overview = await service.get(workspaceId)
    const overviewWorkflow = overview.groups.flatMap((group) => group.workflows).find((entry) => entry.workflowId === workflowId)!
    const detail = await service.workflowDetail(workspaceId, workflowId)

    expect(detail).toMatchObject({
      workspaceId,
      workflowId,
      name: "Create order",
      environmentId: staging,
      defaultEnvironmentId: staging,
      runsPerWorkflow: 30,
    })
    expect(detail.marks).toEqual(overviewWorkflow.marks)
    expect(detail.marks.map((mark) => mark.status)).toEqual(["completed", "failed", "skipped", "completed"])
    const skipped = detail.marks.find((mark) => mark.status === "skipped")!
    expect(skipped.runId).toBeNull()

    // Only non-skipped displayed runs get timings; the failed iteration opens its group.
    expect(detail.runs.map((run) => run.runId)).toEqual([oldRun, failedIteration, noResults])
    expect(detail.runs.find((run) => run.runId === oldRun)?.steps).toEqual([
      { nodeId: "login", status: "passed", durationMs: 100, order: 0, usualMs: null },
      { nodeId: "order", status: "passed", durationMs: 50, order: 1, usualMs: null },
    ])
    expect(detail.runs.find((run) => run.runId === failedIteration)?.steps).toEqual([
      { nodeId: "order", status: "failed", durationMs: 80, order: 0, usualMs: null },
    ])
    expect(detail.runs.find((run) => run.runId === noResults)?.steps).toEqual([])

    const all = await service.workflowDetail(workspaceId, workflowId, { environmentId: null })
    expect(all.environmentId).toBeNull()
    expect(all.marks).toHaveLength(5)
    expect(all.runs.some((run) => run.runId !== oldRun && run.runId !== failedIteration && run.runId !== noResults)).toBe(true)

    const devOnly = await service.workflowDetail(workspaceId, workflowId, { environmentId: dev })
    expect(devOnly.marks.map((mark) => mark.environmentId)).toEqual([dev])
    expect(devOnly.runs).toHaveLength(1)
  })

  it("rejects an unknown or foreign workflow, a foreign environment and an unknown workspace", async () => {
    const workspace = seedWorkspace("one")
    const other = seedWorkspace("two")
    const workflowId = workflows.create({ workspaceId: workspace.workspaceId, name: "wf" }).workflowId
    const foreignWorkflowId = workflows.create({ workspaceId: other.workspaceId, name: "theirs" }).workflowId

    await expect(service.workflowDetail(workspace.workspaceId, "missing")).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.workflowDetail(workspace.workspaceId, foreignWorkflowId)).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.workflowDetail(workspace.workspaceId, workflowId, { environmentId: other.staging })).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.workflowDetail("missing-workspace", workflowId)).rejects.toBeInstanceOf(NotFoundError)
  })

  it("caps marks and timed runs at runsPerWorkflow, keeping the newest", async () => {
    const { workspaceId, staging } = seedWorkspace("cap")
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    const ids = [1, 2, 3, 4].map((n) =>
      seedRun(workspaceId, workflowId, { at: minutesAgo(50 - n), environmentId: staging, workflowRev: 1 }),
    )
    const detail = await service.workflowDetail(workspaceId, workflowId, { runsPerWorkflow: 2 })
    expect(detail.runsPerWorkflow).toBe(2)
    expect(detail.marks.map((mark) => mark.runId)).toEqual([ids[2], ids[3]])
    expect(detail.runs.map((run) => run.runId)).toEqual([ids[2], ids[3]])
  })
})

describe("RunOverviewService.workflowDetail — usual per-step timing", () => {
  it("takes each node's median over the same environment's 7-day passing runs, requiring 3 samples", async () => {
    const { workspaceId, staging, dev } = seedWorkspace("usual")
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    for (const [index, duration] of [100, 120, 140].entries()) {
      const runId = seedRun(workspaceId, workflowId, { at: minutesAgo(300 - index), environmentId: staging })
      seedSteps(runId, [
        { nodeId: "login", status: "passed", duration },
        ...(index < 2 ? [{ nodeId: "branch", status: "passed" as const, duration: 30 }] : []),
      ])
    }
    const failed = seedRun(workspaceId, workflowId, { at: minutesAgo(200), environmentId: staging, status: "failed" })
    seedSteps(failed, [{ nodeId: "login", status: "failed", duration: 999 }])
    const old = seedRun(workspaceId, workflowId, { at: minutesAgo(8 * 24 * 60), environmentId: staging })
    seedSteps(old, [{ nodeId: "login", status: "passed", duration: 999 }])
    const otherEnv = seedRun(workspaceId, workflowId, { at: minutesAgo(150), environmentId: dev })
    seedSteps(otherEnv, [{ nodeId: "login", status: "passed", duration: 999 }])
    const latest = seedRun(workspaceId, workflowId, {
      at: minutesAgo(1),
      environmentId: staging,
      status: "failed",
    })
    seedSteps(latest, [
      { nodeId: "login", status: "passed", duration: 130 },
      { nodeId: "branch", status: "passed", duration: 35 },
    ])

    const detail = await service.workflowDetail(workspaceId, workflowId)
    expect(detail.environmentId).toBe(staging)
    const steps = detail.runs.find((run) => run.runId === latest)!.steps
    expect(steps.find((step) => step.nodeId === "login")?.usualMs).toBe(120)
    // Only 2 passing samples for this node: no usual value.
    expect(steps.find((step) => step.nodeId === "branch")?.usualMs).toBeNull()

    // With every environment selected, the baseline follows the latest run's environment.
    const all = await service.workflowDetail(workspaceId, workflowId, { environmentId: null })
    expect(all.runs.find((run) => run.runId === latest)?.steps.find((step) => step.nodeId === "login")?.usualMs).toBe(120)
  })

  it("counts a passing data-driven group once toward the per-node window", async () => {
    const { workspaceId, staging } = seedWorkspace("grouped usual")
    const workflowId = workflows.create({ workspaceId, name: "wf" }).workflowId
    for (const [index, at] of [minutesAgo(300), minutesAgo(200)].entries()) {
      const runId = seedRun(workspaceId, workflowId, { at, environmentId: staging })
      seedSteps(runId, [{ nodeId: "login", status: "passed", duration: [100, 100][index]! }])
    }
    const groupId = "group-1"
    const iterations = [1, 2, 3].map((index) =>
      seedRun(workspaceId, workflowId, {
        at: minutesAgo(100 - index),
        environmentId: staging,
        iteration: { groupId, index, count: 3 },
      }),
    )
    seedSteps(iterations[0]!, [{ nodeId: "login", status: "passed", duration: 50 }])
    seedSteps(iterations[1]!, [{ nodeId: "login", status: "passed", duration: 60 }])
    seedSteps(iterations[2]!, [{ nodeId: "login", status: "passed", duration: 1000 }])
    const latest = seedRun(workspaceId, workflowId, {
      at: minutesAgo(1),
      environmentId: staging,
      status: "failed",
    })
    seedSteps(latest, [{ nodeId: "login", status: "passed", duration: 1100 }])

    const detail = await service.workflowDetail(workspaceId, workflowId)
    const groupMark = detail.marks.find((mark) => mark.runId === iterations[2])
    expect(groupMark).toMatchObject({ iterationCount: 3 })
    // Samples are the two singles and the group's newest iteration: median(100, 100, 1000).
    expect(detail.runs.find((run) => run.runId === latest)?.steps[0]?.usualMs).toBe(100)
  })
})

describe("RunOverviewService.workflowDetail — edit markers", () => {
  it("marks a changed revision between adjacent runs with the retained writer and time, skipping skips and unchanged runs", async () => {
    const { workspaceId, staging } = seedWorkspace("edits")
    const project = collections.create({ workspaceId, name: "Checkout" }).collectionId
    const workflowId = workflows.create({ workspaceId, name: "Orders", collectionId: project }).workflowId
    workflows.update(workflowId, { name: "Orders v2" }, "canvas")
    workflows.update(workflowId, { name: "Orders v3" }, "agent:Claude Code")
    const revisions = workflows.revisions.list(workflowId)
    const canvasRevision = revisions.find((revision) => revision.source === "canvas")!
    const agentRevision = revisions.find((revision) => revision.source === "agent:Claude Code")!
    db.kvStore.set("UPDATE workflow_revisions SET createdAt = ? WHERE id = ?", [minutesAgo(55), canvasRevision.revisionId])
    db.kvStore.set("UPDATE workflow_revisions SET createdAt = ? WHERE id = ?", [minutesAgo(35), agentRevision.revisionId])

    const first = seedRun(workspaceId, workflowId, { at: minutesAgo(60), environmentId: staging, workflowRev: 1 })
    const second = seedRun(workspaceId, workflowId, { at: minutesAgo(50), environmentId: staging, workflowRev: 2 })
    const third = seedRun(workspaceId, workflowId, { at: minutesAgo(40), environmentId: staging, workflowRev: 3 })
    const unchanged = seedRun(workspaceId, workflowId, { at: minutesAgo(30), environmentId: staging, workflowRev: 3 })
    const missingRev = seedRun(workspaceId, workflowId, { at: minutesAgo(20), environmentId: staging, workflowRev: null })
    const afterMissing = seedRun(workspaceId, workflowId, { at: minutesAgo(10), environmentId: staging, workflowRev: 2 })

    // A skipped project-run mark between two real runs does not break adjacency.
    collections.update(project, {
      workflowOrder: [{ workflowId, order: 0, enabled: true, continueOnFail: false }],
    })
    const projectRun = projectRuns.create({
      projectId: project,
      environmentId: staging,
      items: [{ workflowId, workflowName: "Orders", continueOnFail: true, runId: null, status: "skipped", durationMs: null }],
    })
    projectRuns.update(projectRun.projectRunId, "completed", projectRun.items)
    db.kvStore.set("UPDATE project_runs SET startedAt = ?, finishedAt = ? WHERE id = ?", [
      minutesAgo(45),
      minutesAgo(44),
      projectRun.projectRunId,
    ])

    const detail = await service.workflowDetail(workspaceId, workflowId)
    expect(detail.marks.some((mark) => mark.status === "skipped")).toBe(true)
    expect(detail.editMarkers).toEqual([
      {
        beforeRunId: first,
        afterRunId: second,
        beforeRev: 1,
        afterRev: 2,
        source: "canvas",
        at: minutesAgo(55),
        approximate: false,
      },
      {
        beforeRunId: second,
        afterRunId: third,
        beforeRev: 2,
        afterRev: 3,
        source: "agent:Claude Code",
        at: minutesAgo(35),
        approximate: false,
      },
    ])
    expect(detail.editMarkers.some((marker) => marker.afterRunId === unchanged)).toBe(false)
    expect(detail.editMarkers.some((marker) => marker.afterRunId === missingRev)).toBe(false)
    expect(detail.editMarkers.some((marker) => marker.afterRunId === afterMissing)).toBe(false)
  })

  it("never attributes absent history to an unrelated earlier writer and invents no timestamp", async () => {
    const { workspaceId, staging } = seedWorkspace("sparse edits")
    const sparseWorkflow = workflows.create({ workspaceId, name: "Sparse" }).workflowId
    workflows.update(sparseWorkflow, { name: "Sparse 2" }, "agent:Earlier")
    const sparseRevisions = workflows.revisions.list(sparseWorkflow)
    expect(sparseRevisions).toHaveLength(1)
    expect(sparseRevisions[0]).toMatchObject({ workflowRev: 1, source: "agent:Earlier" })
    const before = seedRun(workspaceId, sparseWorkflow, { at: minutesAgo(40), environmentId: staging, workflowRev: 2 })
    const after = seedRun(workspaceId, sparseWorkflow, { at: minutesAgo(20), environmentId: staging, workflowRev: 3 })
    const sparseDetail = await service.workflowDetail(workspaceId, sparseWorkflow)
    expect(sparseDetail.editMarkers).toEqual([
      {
        beforeRunId: before,
        afterRunId: after,
        beforeRev: 2,
        afterRev: 3,
        source: null,
        at: null,
        approximate: true,
      },
    ])

    const noHistoryWorkflow = workflows.create({ workspaceId, name: "No history" }).workflowId
    const old = seedRun(workspaceId, noHistoryWorkflow, { at: minutesAgo(50), environmentId: staging, workflowRev: 1 })
    const newer = seedRun(workspaceId, noHistoryWorkflow, { at: minutesAgo(10), environmentId: staging, workflowRev: 2 })
    const noHistory = await service.workflowDetail(workspaceId, noHistoryWorkflow)
    expect(noHistory.editMarkers).toEqual([
      {
        beforeRunId: old,
        afterRunId: newer,
        beforeRev: 1,
        afterRev: 2,
        source: null,
        at: null,
        approximate: true,
      },
    ])
  })

  it("marks partial interval history approximate and treats decreasing revisions as inapplicable", async () => {
    const { workspaceId, staging } = seedWorkspace("partial edits")
    const partialWorkflow = workflows.create({ workspaceId, name: "Partial" }).workflowId
    workflows.update(partialWorkflow, { name: "Partial 2" }, "canvas")
    workflows.update(partialWorkflow, { name: "Partial 3" }, "agent:Last")
    const lastRevision = workflows.revisions.list(partialWorkflow).find((revision) => revision.source === "agent:Last")!
    db.kvStore.set("UPDATE workflow_revisions SET createdAt = ? WHERE id = ?", [minutesAgo(35), lastRevision.revisionId])
    const partialBefore = seedRun(workspaceId, partialWorkflow, {
      at: minutesAgo(40),
      environmentId: staging,
      workflowRev: 1,
    })
    const partialAfter = seedRun(workspaceId, partialWorkflow, {
      at: minutesAgo(20),
      environmentId: staging,
      workflowRev: 4,
    })
    const partial = await service.workflowDetail(workspaceId, partialWorkflow)
    expect(partial.editMarkers).toEqual([
      {
        beforeRunId: partialBefore,
        afterRunId: partialAfter,
        beforeRev: 1,
        afterRev: 4,
        source: "agent:Last",
        at: minutesAgo(35),
        approximate: true,
      },
    ])

    const decreasingWorkflow = workflows.create({ workspaceId, name: "Decreasing" }).workflowId
    workflows.update(decreasingWorkflow, { name: "Decreasing 2" }, "canvas")
    workflows.update(decreasingWorkflow, { name: "Decreasing 3" }, "agent:Last")
    expect(workflows.revisions.list(decreasingWorkflow).some((revision) => revision.workflowRev === 2)).toBe(true)
    const earlier = seedRun(workspaceId, decreasingWorkflow, {
      at: minutesAgo(40),
      environmentId: staging,
      workflowRev: 3,
    })
    const later = seedRun(workspaceId, decreasingWorkflow, {
      at: minutesAgo(20),
      environmentId: staging,
      workflowRev: 2,
    })
    const decreasing = await service.workflowDetail(workspaceId, decreasingWorkflow)
    expect(decreasing.editMarkers).toEqual([
      {
        beforeRunId: earlier,
        afterRunId: later,
        beforeRev: 3,
        afterRev: 2,
        source: null,
        at: null,
        approximate: true,
      },
    ])
  })
})

describe("RunOverviewService.workflowDetail — step names", () => {
  it("names each node by its current label and leaves unlabelled nodes out", async () => {
    const { workspaceId } = seedWorkspace("labels")
    const workflowId = workflows.create({
      workspaceId,
      name: "Create order",
      collectionId: null,
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "login", type: "http-request", label: "Log in", position: { x: 100, y: 0 } },
      ],
    }).workflowId

    const detail = await service.workflowDetail(workspaceId, workflowId)

    expect(detail.nodeLabels).toEqual({ login: "Log in" })
  })
})
