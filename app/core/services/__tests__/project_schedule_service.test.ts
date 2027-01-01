import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SCHEDULE_SAVE_CONFLICT_MESSAGE } from "@shared/constants/schedule"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { ScheduleTiming } from "@shared/types/ScheduleTiming"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  AgentRunApprovalRepository,
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  ProjectScheduleRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { BrowserSession } from "../../runner/browser/session"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { ProjectRunner, type ProjectRunHandle, type ProjectRunRequest } from "../../runner/project_runner"
import { SafeHttp } from "../../runner/safe_http"
import { RUN_FILES_DENIED_ERROR, RunScheduler, SCHEDULE_CHANGED_ERROR } from "../../runner/scheduler"
import { startServer, type TestServer } from "../../runner/__tests__/auth_test_servers"
import { CollectionService } from "../collection_service"
import { ProjectExportService } from "../project_export_service"
import { ProjectRunService } from "../project_run_service"
import { ProjectScheduleService } from "../project_schedule_service"
import { RunFilePermissions, type RunFilesDecision } from "../run_file_permissions"
import { RunInputChecker, secretStateOf } from "../run_input_check"
import { ScopeResolver } from "../scope_resolver"
import { serializeWorkspace, workspaceSnapshot } from "../workspace_repo_format"

const DAILY: ScheduleTiming = { every: "day", hour: 8, minute: 0 }
const SAVED_AT = new Date(2027, 0, 1, 7, 0)
const DUE_AT = new Date(2027, 0, 1, 8, 0)

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let environments: EnvironmentRepository
let collections: CollectionRepository
let projectRuns: ProjectRunRepository
let schedules: ProjectScheduleRepository
let runs: RunRepository
let approvals: AgentRunApprovalRepository
let scopeResolver: ScopeResolver
let scheduler: RunScheduler
let service: ProjectScheduleService
let api: TestServer
let other: TestServer
let workspaceId: string
let environmentId: string
let dir: string
let secrets: Record<string, string>
/** Every request either server got, with its `authorization`. */
let received: string[]
/** The project runs the schedule started, and what it asked the runner for. */
let started: (ProjectRunHandle & { request: ProjectRunRequest })[]
const onFailed = vi.fn<(projectRun: ProjectRun, name: string) => void>()
const askFiles = vi.fn<() => Promise<RunFilesDecision>>()
const approveAgentRun = vi.fn(async () => "deny" as const)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
  vi.setSystemTime(SAVED_AT)
  onFailed.mockReset()
  askFiles.mockReset().mockResolvedValue("always")
  approveAgentRun.mockClear()
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-schedule-")))
  received = []
  started = []
  secrets = { TOKEN: "s3cret-token" }
  const listen = (name: string) =>
    startServer((request, response) => {
      received.push(`${name} ${request.headers.authorization ?? "-"}`)
      if (request.url === "/moved") response.writeHead(302, { location: `${other.base}/elsewhere` })
      response.end("{}")
    })
  api = await listen("api")
  other = await listen("other")

  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  collections = new CollectionRepository(db.kvStore)
  projectRuns = new ProjectRunRepository(db.kvStore)
  schedules = new ProjectScheduleRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  approvals = new AgentRunApprovalRepository(db.kvStore)
  scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  workspaceId = workspaces.create({ name: "Local", slug: "local" }).workspaceId
  environmentId = environments.create({ workspaceId, name: "Staging", variables: { base: api.base } }).environmentId

  const clock = new FixedClockProvider("2027-01-01T07:00:00.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const resolveSecret = async (name: string) => ({ plaintext: secrets[name] ?? null, scopeType: "workspace" as const })
  const files = new RunFilePermissions(workspaces, askFiles)
  scheduler = new RunScheduler({
    runs, workflows, environments, clock, rng, resolveSecret, approveAgentRun,
    agentRunApprovals: approvals,
    http: new SafeHttp(),
    functions: new DynamicFunctions(clock, rng),
    allowFiles: (request, signal) => files.allow(request, signal),
    browser: () => ({ headless: false }),
  })
  const runner = new ProjectRunner({ projectRuns, collections, workflows, environments, runs, scheduler })
  const inputs = new RunInputChecker({
    workflows,
    environments,
    secretState: async (name) => secretStateOf(await resolveSecret(name)),
  })
  service = new ProjectScheduleService({
    schedules,
    projectRuns,
    projectRunService: new ProjectRunService(runner, projectRuns, collections, scopeResolver, {
      check: (workspace, workflow, environment) => inputs.check(workspace, workflow, environment),
      refused: () => undefined,
    }),
    runner: {
      planFor: (workspace, project) => runner.planFor(workspace, project),
      start: (request) => {
        const handle = runner.start(request)
        started.push({ ...handle, request })
        return handle
      },
    },
    collections,
    scopeResolver,
    sources: { workflows, environments, resolveSecret },
    onFailed,
  })
})

afterEach(async () => {
  service.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
  await scheduler.shutdown(500)
  await api.close()
  await other.close()
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const request = (config: Record<string, unknown> = {}): WorkflowNode =>
  ({
    nodeId: "call",
    type: "http-request",
    position: { x: 1, y: 0 },
    config: { method: "GET", url: "{{env.base}}/x", headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }], ...config },
  }) as WorkflowNode

function seedProject(node: WorkflowNode = request(), name = "Checkout API") {
  const projectId = collections.create({ workspaceId, name }).collectionId
  const workflowId = workflows.create({
    workspaceId,
    name: `${name} flow`,
    collectionId: projectId,
    nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, node, { nodeId: "end", type: "end", position: { x: 2, y: 0 } }],
    edges: [{ edgeId: "e1", source: "start", target: node.nodeId }, { edgeId: "e2", source: node.nodeId, target: "end" }],
  }).workflowId
  return { projectId, workflowId }
}

const change = (workflowId: string, node: WorkflowNode): void => {
  const workflow = workflows.getById(workflowId)!
  workflows.update(workflowId, { nodes: workflow.nodes.map((old) => (old.nodeId === node.nodeId ? node : old)) })
}

async function save(projectId: string, over: { environmentId?: string | null; enabled?: boolean } = {}) {
  const environment = over.environmentId === undefined ? environmentId : over.environmentId
  const shown = await service.preview(workspaceId, projectId, environment)
  return service.save({ workspaceId, projectId, timing: DAILY, environmentId: environment, enabled: over.enabled ?? true, shown })
}

/** The schedule's time has come; resolves once what it started has ended. */
async function comesDue(at = DUE_AT): Promise<void> {
  vi.setSystemTime(at)
  await service.tick()
  await Promise.all(started.map((handle) => handle.done))
}

const projectRunStarted = (): ProjectRun => projectRuns.getById(started[0]!.projectRun.projectRunId)!
const runError = (): string | null | undefined => runs.getById(projectRunStarted().items[0]!.runId!)?.error

describe("a project's schedule", () => {
  it("sends what was saved, as a scheduled run with no browser to see", async () => {
    const { projectId } = seedProject()
    const browsers: boolean[] = []
    vi.spyOn(BrowserSession.prototype, "close").mockImplementation(async function (this: BrowserSession) {
      browsers.push((this as unknown as { settings: { headless: boolean } }).settings.headless)
    })
    await save(projectId)

    await comesDue()

    expect(received).toEqual(["api Bearer s3cret-token"])
    const projectRun = projectRunStarted()
    expect(projectRun).toMatchObject({ status: "completed", trigger: "schedule", environmentId })
    expect(runs.getById(projectRun.items[0]!.runId!)).toMatchObject({ trigger: "schedule", startedBy: { kind: "project" } })
    expect(browsers).toEqual([true])
    expect(onFailed).not.toHaveBeenCalled()
  })

  it.each<[string, () => WorkflowNode | undefined]>([
    ["the address in the environment", () => (environments.update(environmentId, { variables: { base: other.base } }), undefined)],
    ["the workflow's host", () => request({ url: `${other.base}/x` })],
    ["a secret more", () => request({ headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }, { key: "X", value: "{{secrets.SECOND}}" }] })],
    ["a script that was not there", () => request({ scripts: { preRequest: "aw.variables.set('a', 'b')" } })],
  ])("refuses the run, and sends nothing, after a change of %s", async (_name, changed) => {
    secrets["SECOND"] = "another"
    const { projectId, workflowId } = seedProject()
    await save(projectId)
    const node = changed()
    if (node !== undefined) change(workflowId, node)

    await comesDue()

    expect(received).toEqual([])
    expect(runError()).toBe(SCHEDULE_CHANGED_ERROR)
    expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", trigger: "schedule" }), "Checkout API")
  })

  it("refuses the run saved for https after the address changed to http", async () => {
    environments.update(environmentId, { variables: { base: api.base.replace("http:", "https:") } })
    const { projectId } = seedProject()
    await save(projectId)
    environments.update(environmentId, { variables: { base: api.base } })

    await comesDue()

    expect(received).toEqual([])
    expect(runError()).toBe(SCHEDULE_CHANGED_ERROR)
  })

  it("allows no secret to a workflow that sent none when it was saved", async () => {
    const { projectId, workflowId } = seedProject(request({ headers: [] }))
    await save(projectId)
    change(workflowId, request())

    await comesDue()

    expect(received).toEqual([])
    expect(runError()).toBe(SCHEDULE_CHANGED_ERROR)
  })

  it("holds every request of the run to the hosts that were saved", async () => {
    const { projectId } = seedProject(request({ url: "{{env.base}}/moved" }))
    await save(projectId)

    await comesDue()

    // The saved host answered with a redirect to another, which got nothing.
    expect(received).toEqual(["api Bearer s3cret-token"])
    expect(projectRunStarted().status).toBe("failed")
  })

  it("is not what an agent's run is allowed, whatever the agent calls itself", async () => {
    const { projectId, workflowId } = seedProject()
    await save(projectId)
    await comesDue()
    received = []

    const runId = scheduler.enqueue({ workspaceId, workflowId, selectedEnvironmentId: environmentId, agent: "schedule" })
    await scheduler.whenFinished(runId)

    expect(approveAgentRun).toHaveBeenCalledOnce()
    expect(received).toEqual([])
  })

  it("refuses to save what is no longer what was shown, and keeps nothing", async () => {
    const { projectId, workflowId } = seedProject()
    const shown = await service.preview(workspaceId, projectId, environmentId)
    expect(shown).toEqual([
      { workflowId, workflowName: "Checkout API flow", secretNames: ["TOKEN"], destinations: [api.base], runsScripts: false },
    ])
    change(workflowId, request({ url: `${other.base}/x` }))

    await expect(service.save({ workspaceId, projectId, timing: DAILY, environmentId, enabled: true, shown })).rejects.toThrow(SCHEDULE_SAVE_CONFLICT_MESSAGE)

    expect(await service.get(workspaceId, projectId)).toBeNull()
  })

  it("is turned off whatever became of the workflows, and then allows nothing", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    environments.delete(environmentId)

    const saved = await service.save({ workspaceId, projectId, timing: DAILY, environmentId, enabled: false, shown: [] })

    expect(saved).toMatchObject({ enabled: false, nextAt: null })
    expect(schedules.get(projectId)!.consent).toEqual([])
  })

  it("shows what was allowed and that nothing changed while that still covers what it sends", async () => {
    const { projectId, workflowId } = seedProject()
    const saved = await save(projectId)

    expect(saved).toMatchObject({
      changed: false,
      allowed: [{ workflowId, secretNames: ["TOKEN"], destinations: [api.base], runsScripts: false }],
    })
    expect(await service.get(workspaceId, projectId)).toMatchObject({
      changed: false,
      allowed: saved.allowed,
    })
  })

  it.each<[string, () => WorkflowNode]>([
    ["a new host", () => request({ url: `${other.base}/x` })],
    ["a new secret", () => request({ headers: [{ key: "Authorization", value: "Bearer {{secrets.TOKEN}}" }, { key: "X", value: "{{secrets.SECOND}}" }] })],
    ["a script that was added", () => request({ scripts: { preRequest: "aw.variables.set('a', 'b')" } })],
  ])("says changed when only %s changed", async (_name, changed) => {
    secrets["SECOND"] = "another"
    const { projectId, workflowId } = seedProject()
    await save(projectId)
    change(workflowId, changed())

    expect(await service.get(workspaceId, projectId)).toMatchObject({
      changed: true,
      allowed: [{ workflowId, secretNames: ["TOKEN"], destinations: [api.base], runsScripts: false }],
    })
  })

  it("says not changed when a workflow stopped sending", async () => {
    const { projectId, workflowId } = seedProject()
    await save(projectId)
    change(workflowId, request({ url: `${api.base}/x`, headers: [] }))

    expect(await service.get(workspaceId, projectId)).toMatchObject({ changed: false })
  })

  it("says not changed while it is off, and allows nothing", async () => {
    const { projectId, workflowId } = seedProject()
    await save(projectId, { enabled: false })
    change(workflowId, request({ url: `${other.base}/x` }))

    expect(await service.get(workspaceId, projectId)).toMatchObject({
      enabled: false,
      changed: false,
      allowed: [],
    })
  })

  it("says not changed and does not throw when its environment was deleted", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    environments.delete(environmentId)

    expect(await service.get(workspaceId, projectId)).toMatchObject({
      changed: false,
      allowed: [{ destinations: [api.base], secretNames: ["TOKEN"], runsScripts: false }],
    })
  })

  it("starts a due time once, though it is looked at twice, and has moved on before the run starts", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    vi.setSystemTime(DUE_AT)

    await Promise.all([service.tick(), service.tick()])
    await comesDue()

    expect(started).toHaveLength(1)
    expect(schedules.get(projectId)).toMatchObject({ nextAt: new Date(2027, 0, 2, 8, 0).toISOString(), missed: null })
  })

  it("does not catch up a time that passed more than five minutes ago", async () => {
    const { projectId } = seedProject()
    await save(projectId)

    await comesDue(new Date(2027, 0, 1, 8, 6))

    expect(started).toEqual([])
    expect(received).toEqual([])
    expect(schedules.get(projectId)).toMatchObject({
      nextAt: new Date(2027, 0, 2, 8, 0).toISOString(),
      missed: { at: DUE_AT.toISOString(), reason: "closed" },
    })

    // Four minutes late is still run, and the line about the missed one goes.
    await comesDue(new Date(2027, 0, 2, 8, 4))
    expect(started).toHaveLength(1)
    expect(schedules.get(projectId)!.missed).toBeNull()
  })

  it("does not start a project that is still running", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    projectRuns.create({ projectId, environmentId: null, items: [] })

    await comesDue()

    expect(started).toEqual([])
    expect(schedules.get(projectId)!.missed).toMatchObject({ reason: "running" })
  })

  it("never runs with no environment because its own was deleted", async () => {
    const { projectId } = seedProject(request({ url: `${api.base}/x`, headers: [] }))
    await save(projectId)
    environments.delete(environmentId)

    await comesDue()

    expect(started).toEqual([])
    expect(received).toEqual([])
    expect(schedules.get(projectId)!.missed).toMatchObject({ reason: "refused" })
  })

  it("goes on to the other schedules when one cannot start", async () => {
    secrets["GONE"] = "here"
    const broken = seedProject(request({ headers: [{ key: "X", value: "{{secrets.GONE}}" }] }), "Broken")
    const fine = seedProject()
    await save(broken.projectId)
    await save(fine.projectId)
    delete secrets["GONE"]

    await comesDue()

    expect(started.map((handle) => handle.projectRun.projectId)).toEqual([fine.projectId])
    expect(schedules.get(broken.projectId)!.missed).toMatchObject({ reason: "refused" })
  })

  it("starts nothing once it is disposed, also what it had begun to look at", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    vi.setSystemTime(DUE_AT)

    const looking = service.tick()
    service.dispose()
    await looking

    expect(started).toEqual([])
  })

  it("has a timer only while a schedule is on, and the timer starts what is due", async () => {
    const { projectId } = seedProject()
    service.start()
    expect(vi.getTimerCount()).toBe(0)

    await save(projectId)
    expect(vi.getTimerCount()).toBe(1)
    vi.setSystemTime(new Date(DUE_AT.getTime() - 10_000))
    await vi.advanceTimersByTimeAsync(20_000)
    await vi.waitUntil(() => started.length === 1)
    await started[0]!.done

    await save(projectId, { enabled: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  it("reads no file that no answer for always covers, and asks nobody", async () => {
    const file = path.join(dir, "upload.txt")
    fs.writeFileSync(file, "content")
    const upload = request({ method: "POST", url: `${api.base}/x`, headers: [], bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value: file, active: true }] })
    const { projectId, workflowId } = seedProject(upload)
    await save(projectId)

    await comesDue()

    expect(askFiles).not.toHaveBeenCalled()
    expect(runError()).toBe(RUN_FILES_DENIED_ERROR)
    expect(received).toEqual([])

    // The person allows it for good in a run of their own; the schedule may then.
    await scheduler.whenFinished(scheduler.enqueue({ workspaceId, workflowId }))
    received = []
    started = []
    await comesDue(new Date(2027, 0, 2, 8, 0))
    expect(received).toEqual(["api -"])
  })

  it("is turned off when its project moves to another workspace", async () => {
    const { projectId } = seedProject()
    await save(projectId)
    const target = workspaces.create({ name: "Other", slug: "other" }).workspaceId

    await new CollectionService(collections, workflows, scopeResolver).moveToWorkspace(workspaceId, projectId, target)

    expect(schedules.get(projectId)).toMatchObject({ enabled: false, nextAt: null, consent: [] })
  })

  it("is in no export of the project and in no file of its git repository", async () => {
    const { projectId } = seedProject()
    const exports = new ProjectExportService(collections, workflows, environments, scopeResolver, { list: () => [] } as never, () => "2027-01-01T00:00:00.000Z")
    const written = async () =>
      JSON.stringify([
        await exports.exportProject(workspaceId, projectId),
        [
          ...serializeWorkspace(
            workspaceSnapshot({
              workspace: workspaces.getById(workspaceId)!,
              projects: collections.listByWorkspace(workspaceId).items,
              workflows: workflows.listByWorkspace(workspaceId, true).items,
              environments: environments.listByWorkspace(workspaceId).items,
              presets: [],
            }),
          ),
        ],
      ])
    const before = await written()

    await save(projectId)

    expect(await written()).toBe(before)
  })
})
