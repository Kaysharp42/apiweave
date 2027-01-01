import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { Run } from "@shared/types/Run"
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

it("keeps history's latest run last in both strips when timestamps tie", async () => {
  const { workspaceId } = workspaces.create({ name: "Shop", slug: "shop" })
  const { workflowId } = workflows.create({ workspaceId, name: "Order" })
  seedRun(workspaceId, workflowId, minutesAgo(1), null)
  seedRun(workspaceId, workflowId, minutesAgo(1), null, "failed")
  const latest = runs.getLatestRun(workflowId, workspaceId)!.runId
  const overview = await service.get(workspaceId, { runsPerWorkflow: 1 })
  const detail = await service.workflowDetail(workspaceId, workflowId)
  expect(overview.groups[0]?.workflows[0]?.marks[0]?.runId).toBe(latest)
  expect(detail.marks.at(-1)?.runId).toBe(latest)
})

function seedRun(
  workspaceId: string,
  workflowId: string,
  at: string,
  environmentId: string | null,
  status: Run["status"] = "completed",
  duration = 250,
): string {
  const { runId } = runs.create({ workspaceId, workflowId, selectedEnvironmentId: environmentId, startedBy: { kind: "user" } })
  runs.update(runId, { status, duration, ...(status === "failed" ? { failureMessage: "POST /orders → 500" } : {}) })
  db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ? WHERE id = ?", [at, at, runId])
  return runId
}

/**
 * A workspace with a project "Checkout" (Create order, then Refund, then a
 * workflow that never ran), a workflow outside any project, and two
 * environments, staging used more than dev this week.
 */
function seedWorkspace() {
  const workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
  const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
  const dev = environments.create({ workspaceId, name: "dev", variables: {} }).environmentId
  const project = collections.create({ workspaceId, name: "Checkout" }).collectionId
  const createOrder = workflows.create({ workspaceId, name: "Create order", collectionId: project }).workflowId
  const refund = workflows.create({ workspaceId, name: "Refund", collectionId: project }).workflowId
  const neverRan = workflows.create({ workspaceId, name: "Cleanup", collectionId: project }).workflowId
  const health = workflows.create({ workspaceId, name: "Health", collectionId: null }).workflowId
  collections.update(project, {
    workflowOrder: [
      { workflowId: createOrder, order: 0, enabled: true, continueOnFail: false },
      { workflowId: refund, order: 1, enabled: true, continueOnFail: true },
      { workflowId: neverRan, order: 2, enabled: true, continueOnFail: true },
    ],
  })

  seedRun(workspaceId, refund, minutesAgo(120), staging)
  const failed = seedRun(workspaceId, createOrder, minutesAgo(60), staging, "failed")
  seedRun(workspaceId, health, minutesAgo(10), dev)
  // A project run on staging that failed at Create order and never reached Refund.
  const projectRun = projectRuns.create({
    projectId: project,
    environmentId: staging,
    items: [
      { workflowId: createOrder, workflowName: "Create order", continueOnFail: false, runId: failed, status: "failed", durationMs: 250 },
      { workflowId: refund, workflowName: "Refund", continueOnFail: true, runId: null, status: "skipped", durationMs: null },
    ],
  })
  projectRuns.update(projectRun.projectRunId, "failed", projectRun.items)
  db.kvStore.set("UPDATE project_runs SET startedAt = ?, finishedAt = ? WHERE id = ?", [minutesAgo(61), minutesAgo(59), projectRun.projectRunId])
  return { workspaceId, staging, dev, project, createOrder, refund, neverRan, health, failed, projectRunId: projectRun.projectRunId }
}

describe("RunOverviewService", () => {
  it("defaults to the environment with the most runs this week, and lists projects and workflows latest run first", async () => {
    const seeded = seedWorkspace()
    const overview = await service.get(seeded.workspaceId)

    expect(overview).toMatchObject({ environmentId: seeded.staging, runsPerWorkflow: 30 })
    // Health ran on dev only, so on staging it has never run: its group goes last.
    expect(overview.groups.map((group) => group.name)).toEqual(["Checkout", null])
    const [checkout, loose] = overview.groups
    expect(checkout?.workflows.map((workflow) => workflow.name)).toEqual(["Create order", "Refund", "Cleanup"])
    expect(checkout?.lastRunAt).toBe(minutesAgo(60))
    expect(checkout?.latestProjectRun?.projectRunId).toBe(seeded.projectRunId)
    expect(checkout?.marks).toEqual([
      expect.objectContaining({ runId: null, projectRunId: seeded.projectRunId, status: "failed", durationMs: 120_000 }),
    ])
    expect(loose?.workflows).toEqual([expect.objectContaining({ name: "Health", lastRunAt: null, marks: [] })])
  })

  it("shows a failed run's reason, and a project run that never reached a workflow as a skipped mark", async () => {
    const seeded = seedWorkspace()
    const checkout = (await service.get(seeded.workspaceId)).groups[0]!
    const [createOrder, refund, neverRan] = checkout.workflows

    expect(createOrder?.marks).toEqual([
      expect.objectContaining({ runId: seeded.failed, status: "failed", failureMessage: "POST /orders → 500", startedBy: { kind: "user" } }),
    ])
    // Oldest first: its own run two hours ago, then the project run that stopped before it.
    expect(refund?.marks.map((mark) => [mark.status, mark.runId === null])).toEqual([["completed", false], ["skipped", true]])
    expect(refund?.lastRunAt).toBe(minutesAgo(120))
    expect(neverRan).toMatchObject({ lastRunAt: null, marks: [] })
  })

  it("marks scheduled project runs, their workflow runs and skipped marks with trigger schedule", async () => {
    const workspaceId = workspaces.create({ name: "Scheduled", slug: "scheduled" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const project = collections.create({ workspaceId, name: "Checkout" }).collectionId
    const first = workflows.create({ workspaceId, name: "Create order", collectionId: project }).workflowId
    const second = workflows.create({ workspaceId, name: "Refund", collectionId: project }).workflowId
    collections.update(project, {
      workflowOrder: [
        { workflowId: first, order: 0, enabled: true, continueOnFail: false },
        { workflowId: second, order: 1, enabled: true, continueOnFail: false },
      ],
    })
    const { runId } = runs.create({
      workspaceId,
      workflowId: first,
      selectedEnvironmentId: staging,
      trigger: "schedule",
      startedBy: { kind: "project", projectRunId: "pr-scheduled" },
    })
    runs.update(runId, { status: "completed", duration: 250 })
    db.kvStore.set("UPDATE runs SET createdAt = ?, startedAt = ?, completedAt = ? WHERE id = ?", [
      minutesAgo(10),
      minutesAgo(10),
      minutesAgo(9),
      runId,
    ])
    const projectRun = projectRuns.create({
      projectId: project,
      environmentId: staging,
      trigger: "schedule",
      items: [
        { workflowId: first, workflowName: "Create order", continueOnFail: false, runId, status: "completed", durationMs: 250 },
        { workflowId: second, workflowName: "Refund", continueOnFail: false, runId: null, status: "skipped", durationMs: null },
      ],
    })
    projectRuns.update(projectRun.projectRunId, "completed", projectRun.items)
    db.kvStore.set("UPDATE project_runs SET startedAt = ?, finishedAt = ? WHERE id = ?", [
      minutesAgo(10),
      minutesAgo(9),
      projectRun.projectRunId,
    ])

    const overview = await service.get(workspaceId, { environmentId: null })
    const group = overview.groups.find((item) => item.name === "Checkout")!
    expect(group.marks).toEqual([
      expect.objectContaining({ projectRunId: projectRun.projectRunId, trigger: "schedule" }),
    ])
    const [createOrder, refund] = group.workflows
    expect(createOrder?.marks).toEqual([
      expect.objectContaining({ runId, trigger: "schedule", startedBy: { kind: "project", projectRunId: "pr-scheduled" } }),
    ])
    expect(refund?.marks).toEqual([expect.objectContaining({ status: "skipped", trigger: "schedule" })])

    const detail = await service.workflowDetail(workspaceId, first, { environmentId: null })
    expect(detail.marks).toEqual([expect.objectContaining({ runId, trigger: "schedule" })])
  })

  it("covers every environment with environmentId null, and refuses one outside the workspace", async () => {
    const seeded = seedWorkspace()
    const all = await service.get(seeded.workspaceId, { environmentId: null })
    expect(all.environmentId).toBeNull()
    // Health's dev run is now the newest run anywhere.
    expect(all.groups.map((group) => group.name)).toEqual([null, "Checkout"])

    const dev = await service.get(seeded.workspaceId, { environmentId: seeded.dev })
    expect(dev.groups.find((group) => group.name === "Checkout")?.marks).toEqual([])

    await expect(service.get(seeded.workspaceId, { environmentId: "missing" })).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.get("no-such-workspace")).rejects.toBeInstanceOf(NotFoundError)
  })

  it("caps every strip at runsPerWorkflow, keeping the newest", async () => {
    const seeded = seedWorkspace()
    const later = seedRun(seeded.workspaceId, seeded.createOrder, minutesAgo(5), seeded.staging)
    const overview = await service.get(seeded.workspaceId, { runsPerWorkflow: 1 })
    const createOrder = overview.groups[0]?.workflows[0]
    expect(createOrder?.marks.map((mark) => mark.runId)).toEqual([later])
  })

  it("carries pace computed from passing history beyond a short mark strip", async () => {
    const workspaceId = workspaces.create({ name: "Pace", slug: "pace" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Checkout step", collectionId: null }).workflowId
    for (let index = 0; index < 5; index += 1) seedRun(workspaceId, workflowId, minutesAgo(60 - index), staging, "completed", 100)
    for (let index = 0; index < 5; index += 1) seedRun(workspaceId, workflowId, minutesAgo(10 - index), staging, "completed", 200)
    seedRun(workspaceId, workflowId, minutesAgo(5), staging, "failed", 100)

    const overview = await service.get(workspaceId, { runsPerWorkflow: 1 })
    expect(overview.groups[0]?.workflows[0]).toMatchObject({
      marks: [expect.objectContaining({ status: "failed", at: minutesAgo(5) })],
      pace: {
        usualMs: 150,
        recentMs: 200,
        slower: true,
        slowerSince: minutesAgo(10),
        failingSince: minutesAgo(5),
        flips: 1,
        flaky: false,
      },
    })
  })

  it("judges flaky, flips and failingSince on the full history whatever runsPerWorkflow is", async () => {
    const workspaceId = workspaces.create({ name: "Flaky", slug: "flaky" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Flaky step", collectionId: null }).workflowId
    const statuses: Run["status"][] = ["completed", "failed", "completed", "failed", "completed", "completed", "failed"]
    statuses.forEach((status, index) => seedRun(workspaceId, workflowId, minutesAgo(70 - index * 10), staging, status))

    const pace = async (runsPerWorkflow: number) => {
      const workflow = (await service.get(workspaceId, { runsPerWorkflow })).groups[0]?.workflows[0]
      return { marks: workflow?.marks.length, pace: workflow?.pace }
    }
    const full = await pace(30)
    expect(full.pace).toMatchObject({ flips: 5, flaky: true, failingSince: minutesAgo(10) })
    const short = await pace(3)
    expect(short.marks).toBe(3)
    expect(short.pace).toEqual(full.pace)
  })

  it("keeps an environment's recent passes when other environments ran more recently", async () => {
    const workspaceId = workspaces.create({ name: "Envs", slug: "envs" }).workspaceId
    const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
    const dev = environments.create({ workspaceId, name: "dev", variables: {} }).environmentId
    const workflowId = workflows.create({ workspaceId, name: "Step", collectionId: null }).workflowId
    const day = 24 * 60
    // Passes older than the 7-day window count only through "the newest five".
    for (let index = 0; index < 5; index += 1) seedRun(workspaceId, workflowId, minutesAgo(10 * day + index), staging, "completed", 100)
    for (let index = 0; index < 6; index += 1) seedRun(workspaceId, workflowId, minutesAgo(8 * day + index), dev, "completed", 900)
    seedRun(workspaceId, workflowId, minutesAgo(5), staging, "failed", 100)

    const overview = await service.get(workspaceId)
    expect(overview.environmentId).toBe(staging)
    expect(overview.groups[0]?.workflows[0]?.pace).toMatchObject({ recentMs: 100 })
  })

  it("has no default environment when nothing ran against one this week", async () => {
    const workspaceId = workspaces.create({ name: "Empty", slug: "empty" }).workspaceId
    environments.create({ workspaceId, name: "staging", variables: {} })
    workflows.create({ workspaceId, name: "Draft", collectionId: null })
    const overview = await service.get(workspaceId)
    expect(overview).toMatchObject({ environmentId: null })
    expect(overview.groups[0]?.workflows).toEqual([expect.objectContaining({ name: "Draft", marks: [] })])
  })

  describe("scoped to workflowIds", () => {
    it("returns only the named workflows, in their projects, each identical to the whole read's", async () => {
      const seeded = seedWorkspace()
      const whole = await service.get(seeded.workspaceId, { environmentId: seeded.staging })
      const wholeWorkflows = new Map(whole.groups.flatMap((group) => group.workflows).map((workflow) => [workflow.workflowId, workflow]))

      const scoped = await service.get(seeded.workspaceId, { environmentId: seeded.staging, workflowIds: [seeded.refund, seeded.health] })
      expect(scoped.groups.map((group) => [group.name, group.workflows.map((workflow) => workflow.workflowId)])).toEqual([
        ["Checkout", [seeded.refund]],
        [null, [seeded.health]],
      ])
      for (const workflow of scoped.groups.flatMap((group) => group.workflows)) {
        expect(workflow).toEqual(wholeWorkflows.get(workflow.workflowId))
      }
      // The project's own strip is whole, not trimmed to the named workflows.
      const checkout = scoped.groups[0]!
      expect(checkout.marks).toEqual(whole.groups.find((group) => group.name === "Checkout")?.marks)
      expect(checkout.latestProjectRun?.projectRunId).toBe(seeded.projectRunId)
    })

    it("keeps pace identical to the whole read's when the history runs past the strip", async () => {
      const workspaceId = workspaces.create({ name: "Pace", slug: "pace-scoped" }).workspaceId
      const staging = environments.create({ workspaceId, name: "staging", variables: {} }).environmentId
      const flaky = workflows.create({ workspaceId, name: "Flaky", collectionId: null }).workflowId
      const other = workflows.create({ workspaceId, name: "Other", collectionId: null }).workflowId
      const statuses: Run["status"][] = ["completed", "failed", "completed", "failed", "completed", "completed", "failed"]
      statuses.forEach((status, index) => seedRun(workspaceId, flaky, minutesAgo(70 - index * 10), staging, status))
      seedRun(workspaceId, other, minutesAgo(3), staging)

      const whole = (await service.get(workspaceId, { runsPerWorkflow: 3 })).groups[0]!.workflows.find((workflow) => workflow.workflowId === flaky)
      const scoped = await service.get(workspaceId, { runsPerWorkflow: 3, workflowIds: [flaky] })
      expect(scoped.groups[0]?.workflows).toEqual([whole])
      expect(whole?.pace).toMatchObject({ flaky: true, flips: 5 })
    })

    it("leaves out ids that are not in the workspace, and reads nothing for only such ids", async () => {
      const seeded = seedWorkspace()
      const other = workspaces.create({ name: "Other", slug: "other" }).workspaceId
      const foreign = workflows.create({ workspaceId: other, name: "Theirs", collectionId: null }).workflowId

      const mixed = await service.get(seeded.workspaceId, { workflowIds: [seeded.health, foreign, "missing"] })
      expect(mixed.groups.flatMap((group) => group.workflows.map((workflow) => workflow.workflowId))).toEqual([seeded.health])
      const none = await service.get(seeded.workspaceId, { workflowIds: [foreign, "missing"] })
      expect(none.groups).toEqual([])
    })

    it("counts the default environment only when the request names none", async () => {
      const seeded = seedWorkspace()
      const counted = vi.spyOn(runs, "countRunsByEnvironment")
      await service.get(seeded.workspaceId, { environmentId: seeded.dev, workflowIds: [seeded.health] })
      await service.get(seeded.workspaceId, { environmentId: null })
      expect(counted).not.toHaveBeenCalled()
      const defaulted = await service.get(seeded.workspaceId, { workflowIds: [seeded.health] })
      expect(counted).toHaveBeenCalledTimes(1)
      expect(defaulted.environmentId).toBe(seeded.staging)
    })
  })
})
