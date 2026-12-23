import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { ProjectRunner, type ProjectRunScheduler } from "../../runner/project_runner"
import { RunInputChecker, describeMissingRunInputs, secretStateOf, type SecretState } from "../run_input_check"
import { MissingRunInputsError, RunService, type RunInputGate, type RunTrigger } from "../run_service"
import { ProjectRunService } from "../project_run_service"
import { ScopeResolver } from "../scope_resolver"
import { NotFoundError, ValidationError } from "../../ipc/errors"
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let environments: EnvironmentRepository
let workspaceId: string
/** Stored secret values by `name@scopeId`: the environment's id, or the workspace's. */
let stored: Map<string, string>

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  workspaceId = workspaces.create({ name: "w", slug: "w" }).workspaceId
  stored = new Map()
})

afterEach(() => db.close())

/** The environment > workspace chain over `stored`, read into a state the way main reads it. */
async function secretState(name: string, chain: { environmentId?: string; workspaceId: string }): Promise<SecretState> {
  const scopes: ["environment" | "workspace", string | undefined][] = [["environment", chain.environmentId], ["workspace", chain.workspaceId]]
  for (const [scopeType, id] of scopes) {
    const plaintext = id === undefined ? undefined : stored.get(`${name}@${id}`)
    if (plaintext !== undefined) return secretStateOf({ plaintext, scopeType })
  }
  return secretStateOf({ plaintext: null, scopeType: null })
}

function checker(): RunInputChecker {
  return new RunInputChecker({ workflows, environments, secretState })
}

function gate(refused: (refusal: RunInputsRefusal, agent: string | undefined) => void): RunInputGate {
  const inputs = checker()
  return { check: (ws, wf, env) => inputs.check(ws, wf, env), refused }
}

function http(nodeId: string, config: Record<string, unknown>, label?: string) {
  return { nodeId, type: "http-request" as const, position: { x: 0, y: 0 }, config, ...(label === undefined ? {} : { label }) }
}

function workflow(
  name: string,
  nodes: ReturnType<typeof http>[] | Record<string, unknown>[],
  options: { selectedEnvironmentId?: string | null; collectionId?: string } = {},
): string {
  return workflows.create({
    workspaceId,
    name,
    nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, ...nodes] as never,
    edges: [],
    selectedEnvironmentId: options.selectedEnvironmentId ?? null,
    ...(options.collectionId === undefined ? {} : { collectionId: options.collectionId }),
  }).workflowId
}

describe("RunInputChecker", () => {
  it("names unset env variables and secrets with the steps that read them", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const id = workflow("Login", [
      http("a", { url: "{{env.BASE_URL}}/login", headers: [{ key: "X-Tenant", value: "{{ env.TENANT }}" }] }, "Sign in"),
      http("b", { url: "{{env.BASE_URL}}/me", auth: { type: "bearer", bearer: { token: "{{secrets.API_TOKEN}}" } }, body: "{{env.USER.email}}" }),
    ])

    const check = await checker().check(workspaceId, id, env.environmentId)

    const a = { workflowId: id, workflowName: "Login", nodeId: "a", nodeLabel: "Sign in" }
    const b = { workflowId: id, workflowName: "Login", nodeId: "b", nodeLabel: "b" }
    expect(check.environment).toEqual({ environmentId: env.environmentId, name: "Dev" })
    expect(check.missing).toEqual([
      { kind: "env", name: "TENANT", reason: "unset", storedIn: null, usedBy: [a] },
      { kind: "env", name: "USER", reason: "unset", storedIn: null, usedBy: [b] },
      { kind: "secret", name: "API_TOKEN", reason: "unset", storedIn: null, usedBy: [b] },
    ])
  })

  it("counts an env variable as missing only when the runner could not substitute it: null, not blank text", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { EMPTY: "", BLANK: "  ", NULLED: null, ZERO: 0, OFF: false } })
    const id = workflow("w", [http("a", { url: "{{env.EMPTY}}{{env.BLANK}}{{env.NULLED}}{{env.ZERO}}{{env.OFF}}" })])

    const missing = (await checker().check(workspaceId, id, env.environmentId)).missing

    expect(missing.map(({ kind, name, reason, storedIn }) => ({ kind, name, reason, storedIn }))).toEqual([
      { kind: "env", name: "NULLED", reason: "unset", storedIn: null },
    ])
  })

  it("names empty secrets, with the scope an empty secret sits in", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: {} })
    stored.set(`ENV_EMPTY@${env.environmentId}`, "")
    stored.set(`WS_EMPTY@${workspaceId}`, " ")
    const id = workflow("w", [http("a", { headers: { a: "{{secrets.ENV_EMPTY}}", b: "{{secrets.WS_EMPTY}}" } })])

    const missing = (await checker().check(workspaceId, id, env.environmentId)).missing

    expect(missing.map(({ kind, name, reason, storedIn }) => ({ kind, name, reason, storedIn }))).toEqual([
      { kind: "secret", name: "ENV_EMPTY", reason: "empty", storedIn: "environment" },
      { kind: "secret", name: "WS_EMPTY", reason: "empty", storedIn: "workspace" },
    ])
  })

  it("reads an environment as a run does: a variable it nulls hides the one it inherits, one it blanks is set", async () => {
    const base = environments.create({ workspaceId, name: "Base", variables: { BASE_URL: "http://x", TOKEN: "t", SUFFIX: "s" } })
    const env = environments.create({ workspaceId, name: "Dev", baseEnvironmentId: base.environmentId, variables: { TOKEN: null, SUFFIX: "" } })
    stored.set(`ENV_KEY@${env.environmentId}`, "k")
    stored.set(`WS_KEY@${workspaceId}`, "k")
    const id = workflow("w", [
      http("a", { url: "{{env.BASE_URL}}{{env.SUFFIX}}", headers: { a: "{{secrets.ENV_KEY}}", b: "{{secrets.WS_KEY}}", c: "{{env.TOKEN}}" } }),
    ])

    const missing = (await checker().check(workspaceId, id, env.environmentId)).missing

    expect(missing.map(({ name, reason }) => ({ name, reason }))).toEqual([{ name: "TOKEN", reason: "unset" }])
  })

  it("fails as not found, naming it, for an environment that does not exist or is in another workspace", async () => {
    const other = workspaces.create({ name: "o", slug: "o" }).workspaceId
    const elsewhere = environments.create({ workspaceId: other, name: "Theirs", variables: {} })
    const id = workflow("w", [http("a", { url: "{{env.BASE_URL}}" })], { selectedEnvironmentId: elsewhere.environmentId })

    const error = await checker().check(workspaceId, id, "env-gone").catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(NotFoundError)
    expect((error as NotFoundError).message).toBe("environment env-gone not found")
    // The workflow's saved environment, read when the request names none, fails the same way.
    await expect(checker().check(workspaceId, id, undefined)).rejects.toThrow(`environment ${elsewhere.environmentId} not found`)
    await expect(checker().check(workspaceId, id, null)).resolves.toMatchObject({ environment: null })
  })

  it("uses the workflow's saved environment unless told otherwise, and none when told null", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const id = workflow("w", [http("a", { url: "{{env.BASE_URL}}" })], { selectedEnvironmentId: env.environmentId })

    expect((await checker().check(workspaceId, id, undefined)).missing).toEqual([])
    const none = await checker().check(workspaceId, id, null)
    expect(none.environment).toBeNull()
    expect(none.missing.map((input) => input.name)).toEqual(["BASE_URL"])
  })

  it("scans the workflows a Call Workflow node reaches, once each, and skips canvas notes", async () => {
    const child = workflow("Auth", [http("token", { url: "{{env.AUTH_URL}}" }, "Token")])
    const id = workflow("Parent", [
      { nodeId: "call", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: child } },
      { nodeId: "call2", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: child } },
      { nodeId: "note", type: "note", position: { x: 0, y: 0 }, config: { text: "{{env.IGNORED}}" } },
    ])

    const check = await checker().check(workspaceId, id, null)

    expect(check.missing).toEqual([
      { kind: "env", name: "AUTH_URL", reason: "unset", storedIn: null, usedBy: [{ workflowId: child, workflowName: "Auth", nodeId: "token", nodeLabel: "Token" }] },
    ])
  })

  it("scans a browser Fill step, so an unset secret refuses the run instead of failing that step", async () => {
    const id = workflow("Checkout", [
      {
        nodeId: "type",
        type: "browser",
        label: "Type password",
        position: { x: 0, y: 0 },
        config: {
          action: "fill",
          locator: { kind: "label", value: "Password" },
          value: "{{secrets.UNSET_PASSWORD_1}}",
        },
      },
    ])

    const check = await checker().check(workspaceId, id, null)

    expect(check.missing).toEqual([
      {
        kind: "secret",
        name: "UNSET_PASSWORD_1",
        reason: "unset",
        storedIn: null,
        usedBy: [{ workflowId: id, workflowName: "Checkout", nodeId: "type", nodeLabel: "Type password" }],
      },
    ])
  })

  it("reads an indexed env path as its root variable, as the runner resolves it", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { HOSTS: ["http://a", "http://b"] } })
    const id = workflow("w", [http("a", { url: "{{env.HOSTS[1]}}/x", body: "{{ env.MISSING[0].url }}" })])
    const missing = (await checker().check(workspaceId, id, env.environmentId)).missing
    expect(missing.map((input) => input.name)).toEqual(["MISSING"])
  })

  it("ignores placeholders the runner would not resolve as a secret", async () => {
    const id = workflow("w", [http("a", { url: "{{secrets.not-a-name}}", body: "{{variables.x}} {{data.y}} {{prev.response.body}}" })])
    expect((await checker().check(workspaceId, id, null)).missing).toEqual([])
  })

  it("counts a secret a script reads by literal name, as the scheduler resolves it", async () => {
    const id = workflow("w", [
      http("a", { url: "http://x", scripts: { preRequest: 'aw.request.headers.Authorization = aw.secrets.get("SCRIPT_KEY")' } }),
    ])

    expect((await checker().check(workspaceId, id, null)).missing).toEqual([
      { kind: "secret", name: "SCRIPT_KEY", reason: "unset", storedIn: null, usedBy: [{ workflowId: id, workflowName: "w", nodeId: "a", nodeLabel: "a" }] },
    ])
  })

  it("says who can fix what, for a reader that sees only the message", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { EMPTY: "", NULLED: null } })
    stored.set(`BLANK@${workspaceId}`, " ")
    const id = workflow("Login", [
      http("a", { url: "{{env.BASE_URL}}{{env.EMPTY}}{{env.NULLED}}", headers: { k: "{{secrets.KEY}}", b: "{{secrets.BLANK}}" } }),
    ])
    const check = await checker().check(workspaceId, id, env.environmentId)

    const message = describeMissingRunInputs({ target: { kind: "workflow", name: "Login" }, checks: [check] })

    expect(message).toContain("Nothing was sent")
    expect(message).toContain("environment variables {{env.BASE_URL}}, {{env.NULLED}} are not set (missing, or null) in environment 'Dev'.")
    expect(message).toContain(`Set the variables in environment 'Dev' (${env.environmentId}).`)
    expect(message).not.toContain("{{env.EMPTY}}")
    expect(message).toContain("secrets {{secrets.BLANK}} (empty), {{secrets.KEY}} have no value")
    expect(message).toContain("Only the user can add or change a secret")
  })
})

describe("secretStateOf", () => {
  it("reads a resolved secret as unset, empty in the scope that holds it, or set", () => {
    expect(secretStateOf({ plaintext: null, scopeType: null })).toEqual({ state: "unset" })
    // A stored name with no ciphertext resolves to a scope but no value: still unset.
    expect(secretStateOf({ plaintext: null, scopeType: "workspace" })).toEqual({ state: "unset" })
    expect(secretStateOf({ plaintext: "", scopeType: "environment" })).toEqual({ state: "empty", storedIn: "environment" })
    expect(secretStateOf({ plaintext: " \t\n", scopeType: "workspace" })).toEqual({ state: "empty", storedIn: "workspace" })
    expect(secretStateOf({ plaintext: " value ", scopeType: "workspace" })).toEqual({ state: "set" })
  })
})

describe("RunService refuses a run that reads unset or empty values", () => {
  function service(refused: (refusal: RunInputsRefusal, agent: string | undefined) => void) {
    const enqueue = vi.fn(() => "run-1")
    const trigger = { enqueue, cancel: () => false } as unknown as RunTrigger
    const runs = new RunRepository(db.kvStore)
    const scope = new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true })
    return { runService: new RunService(runs, scope, trigger, undefined, gate(refused)), enqueue }
  }

  it("before anything is enqueued, telling the gate which agent asked", async () => {
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    const error = await runService.createRun(workspaceId, { workflowId: id }, { agent: "claude-code" }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MissingRunInputsError)
    expect(error).toBeInstanceOf(ValidationError)
    expect((error as MissingRunInputsError).details).toMatchObject({
      runInputs: { target: { kind: "workflow", name: "Login" }, checks: [{ workflowId: id, missing: [{ kind: "env", name: "BASE_URL" }] }] },
    })
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ target: { kind: "workflow", name: "Login" } }), "claude-code")
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("for data-driven runs too", async () => {
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    await expect(runService.createIterations(workspaceId, { workflowId: id, rows: [{}] })).rejects.toBeInstanceOf(MissingRunInputsError)
    expect(refused).toHaveBeenCalledWith(expect.anything(), undefined)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("for a browser inspection an agent asks for", async () => {
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    await expect(
      runService.inspectBrowser(workspaceId, { workflowId: id, screenshot: false, maxBytes: 1000 }, { agent: "claude-code" }),
    ).rejects.toBeInstanceOf(MissingRunInputsError)
    expect(refused).toHaveBeenCalledWith(expect.anything(), "claude-code")
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("returns the run a retried operationId already started, even when its inputs have since gone", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const runs = new RunRepository(db.kvStore)
    const enqueue = vi.fn(() => runs.create({ workspaceId, workflowId: id, selectedEnvironmentId: env.environmentId }).runId)
    const trigger = { enqueue, cancel: () => false } as unknown as RunTrigger
    const scope = new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true })
    const refused = vi.fn()
    const runService = new RunService(runs, scope, trigger, undefined, gate(refused))
    const input = { workflowId: id, selectedEnvironmentId: env.environmentId }

    const first = await runService.createRun(workspaceId, input, { operationId: "op-1", agent: "claude-code" })
    environments.update(env.environmentId, { variables: {} })
    const retried = await runService.createRun(workspaceId, input, { operationId: "op-1", agent: "claude-code" })

    expect(retried.runId).toBe(first.runId)
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(refused).not.toHaveBeenCalled()
    // A new operation is checked as usual.
    await expect(runService.createRun(workspaceId, input, { operationId: "op-2" })).rejects.toBeInstanceOf(MissingRunInputsError)
  })

  it("refuses racing first attempts of one operationId once, without enqueueing", async () => {
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    const results = await Promise.allSettled([
      runService.createRun(workspaceId, { workflowId: id }, { operationId: "op-1" }),
      runService.createRun(workspaceId, { workflowId: id }, { operationId: "op-1" }),
    ])

    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"])
    expect(refused).toHaveBeenCalledTimes(1)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("names a requested environment that does not exist, rather than calling the run environment-less", async () => {
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    const error = await runService.createRun(workspaceId, { workflowId: id, selectedEnvironmentId: "env-gone" }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(NotFoundError)
    expect((error as Error).message).toBe("environment env-gone not found")
    expect(refused).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("and lets a run whose values are all set through", async () => {
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const id = workflow("Login", [http("a", { url: "{{env.BASE_URL}}" })])
    const refused = vi.fn()
    const { runService, enqueue } = service(refused)

    await runService.createRun(workspaceId, { workflowId: id, selectedEnvironmentId: env.environmentId }).catch(() => undefined)

    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(refused).not.toHaveBeenCalled()
    expect((await runService.checkInputs(workspaceId, id, env.environmentId)).missing).toEqual([])
  })
})

describe("ProjectRunService refuses a project whose workflows read unset or empty values", () => {
  function setup(refused: (refusal: RunInputsRefusal, agent: string | undefined) => void) {
    const collections = new CollectionRepository(db.kvStore)
    const projectRuns = new ProjectRunRepository(db.kvStore)
    const enqueue = vi.fn(() => "run-1")
    const scheduler = { enqueue, cancel: () => false, whenFinished: async () => "completed" } as unknown as ProjectRunScheduler
    const runner = new ProjectRunner({ projectRuns, collections, workflows, environments, runs: new RunRepository(db.kvStore), scheduler })
    const scope = new ScopeResolver({ workspaceExists: () => true, environmentExists: () => true })
    return { service: new ProjectRunService(runner, projectRuns, collections, scope, gate(refused)), collections, projectRuns, enqueue }
  }

  it("before any workflow runs, with one check per workflow that lacks something", async () => {
    const refused = vi.fn()
    const { service, collections, projectRuns, enqueue } = setup(refused)
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const projectId = collections.create({ workspaceId, name: "Smoke" }).collectionId
    workflow("Fine", [http("a", { url: "{{env.BASE_URL}}" })], { collectionId: projectId })
    const lacking = workflow("Lacking", [http("a", { url: "{{env.BASE_URL}}", headers: { k: "{{secrets.KEY}}" } })], { collectionId: projectId })

    const error = await service.start(workspaceId, projectId, env.environmentId, "claude-code").catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MissingRunInputsError)
    const refusal = (error as MissingRunInputsError).refusal
    expect(refusal.target).toEqual({ kind: "project", name: "Smoke" })
    expect(refusal.checks.map((check) => [check.workflowId, check.missing.map((item) => item.name)])).toEqual([[lacking, ["KEY"]]])
    expect((error as Error).message).toContain("Project 'Smoke' not started")
    expect((error as Error).message).toContain("Workflow 'Lacking': ")
    expect((error as Error).message).not.toContain(lacking)
    expect(refused).toHaveBeenCalledWith(refusal, "claude-code")
    expect(enqueue).not.toHaveBeenCalled()
    expect(projectRuns.listByProject(projectId)).toEqual([])
  })

  it("names an environment that does not exist, before any workflow runs", async () => {
    const refused = vi.fn()
    const { service, collections, projectRuns, enqueue } = setup(refused)
    const projectId = collections.create({ workspaceId, name: "Smoke" }).collectionId
    workflow("Fine", [http("a", { url: "{{env.BASE_URL}}" })], { collectionId: projectId })

    const error = await service.start(workspaceId, projectId, "env-gone").catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(NotFoundError)
    expect((error as Error).message).toBe("environment env-gone not found")
    expect(refused).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
    expect(projectRuns.listByProject(projectId)).toEqual([])
  })

  it("and starts a project whose values are all set", async () => {
    const refused = vi.fn()
    const { service, collections } = setup(refused)
    const env = environments.create({ workspaceId, name: "Dev", variables: { BASE_URL: "http://x" } })
    const projectId = collections.create({ workspaceId, name: "Smoke" }).collectionId
    workflow("Fine", [http("a", { url: "{{env.BASE_URL}}" })], { collectionId: projectId })

    expect((await service.start(workspaceId, projectId, env.environmentId)).status).toBe("running")
    expect(refused).not.toHaveBeenCalled()
  })
})
