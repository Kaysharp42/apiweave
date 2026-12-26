import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import type { InitializedDatabase } from "../../db"
import type { JsonValue } from "@shared/types/JsonValue"
import type { RunResult } from "@shared/types/RunResult"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { NotFoundError } from "../../ipc/errors"
import { RunService } from "../run_service"
import { ScopeResolver } from "../scope_resolver"
import { buildNodeEvidencePage, type EvidenceSelection } from "../run_evidence"
import { sanitizeAgentReadValue } from "../secret_utils"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let service: RunService

const BIG = "x".repeat(300_000)
let workspaceCount = 0

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: () => false,
  })
  service = new RunService(runs, scopeResolver)
})

afterEach(() => db.close())

function createWorkspace(): string {
  workspaceCount += 1
  return workspaces.create({ name: "Shop", slug: `shop-${workspaceCount}` }).workspaceId
}

function evidenceResults(): RunResult[] {
  return [
    {
      nodeId: "a",
      status: "failed",
      duration: 12,
      request: {
        method: "POST",
        url: "https://x.test/a?token=abc&q=1",
        headers: { Authorization: "Bearer s3cret" },
        body: { password: "pw", name: "n" },
      },
      response: { statusCode: 200, body: { items: [{ id: 1 }], token: "t" } },
      error: "Request failed with status 401",
      expectedStatus: 201,
      secretRefs: ["API_TOKEN"],
      unresolvedPlaceholders: ["env.PASSWORD"],
      assertions: [{
        ruleIndex: 0,
        source: "status",
        path: "",
        operator: "equals",
        sourceNodeId: null,
        expectedState: "literal",
        expectedType: "number",
        actualState: "present",
        actualType: "number",
        outcome: "fail",
        reasonCode: "comparison-failed",
      }],
      extractorOutcomes: [{
        producerNodeId: "a",
        variableName: "token",
        path: "response.body.token",
        matched: true,
        observedType: "string",
        failureReason: null,
      }],
    },
    { nodeId: "b", status: "failed", duration: 3, error: "boom" },
    {
      nodeId: "c",
      status: "failed",
      duration: 5,
      error: "Browser step failed",
      browser: {
        action: "expect-url",
        expected: "https://a.test/?token=zzz",
        actual: "https://a.test/?token=zzz",
        ariaSnapshot: "- main\n  - heading \"Hi\"\n  - button \"Go\"\n",
        screenshotArtifactId: "art1",
      },
    },
    { nodeId: "d", status: "passed", duration: 7, response: { statusCode: 200, body: BIG } },
    {
      nodeId: "e",
      status: "passed",
      duration: 8,
      subWorkflow: {
        workflowId: "child-wf",
        runId: "child-run",
        status: "passed",
        nodeCount: 2,
        failedNodeCount: 0,
        outputVariableNames: ["out"],
      },
    },
  ]
}

function seedEvidenceRun(existingWorkspaceId?: string): { workspaceId: string; workflowId: string; runId: string } {
  const workspaceId = existingWorkspaceId ?? createWorkspace()
  const workflowId = workflows.create({ workspaceId, name: "evidence" }).workflowId
  const { runId } = runs.create({ workspaceId, workflowId })
  runs.update(runId, { status: "failed", results: evidenceResults(), failedNodes: ["a", "b", "c"] })
  return { workspaceId, workflowId, runId }
}

async function expectParity(workspaceId: string, runId: string, selection: EvidenceSelection) {
  const full = runs.getById(runId)!
  const expected = buildNodeEvidencePage(full, selection, () => false)
  const actual = await service.getNodeEvidence(workspaceId, runId, selection)
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected))
  return actual
}

describe("RunService.getNodeEvidence", () => {
  it("withholds a credential by its name from a body kept as sent", () => {
    const sent = [
      '{"user":"ada","password":"MARKjson"}',
      "grant_type=password&client_secret=MARKencoded",
      [{ name: "api_key", value: "MARKfield" }, { name: "note", value: "kept" }],
    ]
    const results: RunResult[] = sent.map((body, index) => ({ nodeId: `n${index}`, status: "failed", duration: 1, request: { method: "POST", url: "https://x.test/", body } }))
    const workspaceId = createWorkspace()
    const workflowId = workflows.create({ workspaceId, name: "sent" }).workflowId
    const { runId } = runs.create({ workspaceId, workflowId })
    runs.update(runId, { status: "failed", results })

    const page = JSON.stringify(buildNodeEvidencePage(runs.getById(runId)!, { nodeIds: ["n0", "n1", "n2"] }, () => false))
    expect(page).not.toContain("MARK")
    for (const kept of ["ada", "grant_type=password", "kept"]) expect(page).toContain(kept)
  })

  it("returns a page byte-identical to the full-read path for a single node", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    await expectParity(workspaceId, runId, { nodeIds: ["a"] })
  })

  it("matches the full-read path for mixed order with a missing id", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const selection: EvidenceSelection = { nodeIds: ["c", "nope", "a", "b"] }
    const actual = await expectParity(workspaceId, runId, selection)
    expect(actual.items.map((item) => item.nodeId)).toEqual(["c", "a", "b"])
    expect(actual.missingNodeIds).toEqual(["nope"])
  })

  it("matches the full-read path for all nodes under a budget that omits bodies", async () => {
    const { workspaceId, workflowId } = seedEvidenceRun()
    const runId = runs.create({ workspaceId, workflowId }).runId
    const big = "x".repeat(10_000)
    runs.update(runId, {
      status: "failed",
      results: Array.from({ length: 6 }, (_, index) => ({
        nodeId: `n${index}`,
        status: "failed" as const,
        duration: index,
        request: { method: "POST", url: "https://example.test/submit", body: big },
        response: { statusCode: 500, body: big },
      })),
      failedNodes: ["n0"],
    })
    const selection: EvidenceSelection = {
      nodeIds: ["n0", "n1", "n2", "n3", "n4", "n5"],
      maxBytes: 8192,
    }
    const actual = await expectParity(workspaceId, runId, selection)
    expect(actual.omittedBodyCount).toBeGreaterThan(0)
    expect(actual.items.some((item) => item.budgetOmitted)).toBe(true)
  })

  it("matches the full-read path with path, scope, section, budget and window options", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const selections: EvidenceSelection[] = [
      { nodeIds: ["a"], sections: ["response"], path: "response.body.items[0].id", maxBytes: 8192 },
      { nodeIds: ["a"], sections: ["response"], path: "response.body.missing.path" },
      { nodeIds: ["c"], sections: ["browser"], scope: "main", start: 1, end: 12 },
      { nodeIds: ["a"], sections: ["error"], maxBytes: 8192, start: 0, end: 20 },
    ]
    for (const selection of selections) {
      await expectParity(workspaceId, runId, selection)
    }
    const missingPath = await expectParity(workspaceId, runId, selections[1]!)
    expect(missingPath.items[0]?.response?.pathStatus).toBe("path-missing")
  })

  it("handles duplicate requested ids the same way as the full-read path", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const selection: EvidenceSelection = { nodeIds: ["a", "a"] }
    const actual = await expectParity(workspaceId, runId, selection)
    expect(actual.items.map((item) => item.nodeId)).toEqual(["a", "a"])
    expect(actual.missingNodeIds).toEqual([])
  })

  it("keeps secret-bearing values masked as in the full-read path", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const actual = await expectParity(workspaceId, runId, { nodeIds: ["a", "c"] })
    const pageJson = JSON.stringify(actual)
    expect(pageJson).not.toContain("s3cret")
    expect(pageJson).not.toContain("pw")
    expect(pageJson).not.toContain("zzz")
    expect(pageJson).not.toContain("\"token\":\"t\"")
    // The request URL keeps its query token at the service boundary; the
    // transport's read redaction (unchanged, applied after selection) masks it.
    const readJson = JSON.stringify(sanitizeAgentReadValue(JSON.parse(pageJson) as JsonValue))
    expect(readJson).not.toContain("abc")
    expect(readJson).not.toContain("s3cret")
    expect(readJson).not.toContain("pw")
    expect(readJson).not.toContain("zzz")
  })

  it("reads a live partial run, reporting not-yet-stored nodes as missing until they land", async () => {
    const workspaceId = createWorkspace()
    const workflowId = workflows.create({ workspaceId, name: "live" }).workflowId
    const { runId } = runs.create({ workspaceId, workflowId, status: "running" })
    runs.upsertNodeResult(runId, { nodeId: "done", status: "passed", duration: 1 })

    const first = await service.getNodeEvidence(workspaceId, runId, { nodeIds: ["done", "pending"] })
    expect(first.runStatus).toBe("running")
    expect(first.items.map((item) => item.nodeId)).toEqual(["done"])
    expect(first.missingNodeIds).toEqual(["pending"])

    runs.upsertNodeResult(runId, { nodeId: "pending", status: "failed", duration: 2 })
    const second = await service.getNodeEvidence(workspaceId, runId, { nodeIds: ["done", "pending"] })
    expect(second.items.map((item) => item.nodeId)).toEqual(["done", "pending"])
    expect(second.missingNodeIds).toEqual([])
  })

  it("reports all ids missing after node results are cleared, and not found after the run is deleted", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    runs.clearNodeResults(runId)
    const page = await service.getNodeEvidence(workspaceId, runId, { nodeIds: ["a", "b"] })
    expect(page.items).toEqual([])
    expect(page.missingNodeIds).toEqual(["a", "b"])
    expect(page.runStatus).toBe("failed")

    expect(runs.delete(runId, workspaceId)).toBe(true)
    await expect(service.getNodeEvidence(workspaceId, runId, { nodeIds: ["a"] })).rejects.toBeInstanceOf(NotFoundError)
  })

  it("hides runs in other workspaces and rejects unknown workspaces", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const otherWorkspaceId = createWorkspace()
    await expect(service.getNodeEvidence(otherWorkspaceId, runId, { nodeIds: ["a"] })).rejects.toThrow(
      `run ${runId} not found`,
    )
    await expect(service.getNodeEvidence(workspaceId, "missing-run", { nodeIds: ["a"] })).rejects.toThrow(
      "run missing-run not found",
    )
    await expect(service.getNodeEvidence("missing-ws", runId, { nodeIds: ["a"] })).rejects.toBeInstanceOf(NotFoundError)
  })

  it("drops an invalid stored row like the full-read path and reports it missing", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    db.kvStore.set("INSERT INTO run_node_results (run_id, node_id, result_json) VALUES (?, ?, ?)", [
      runId,
      "bad",
      JSON.stringify({ nodeId: "bad" }),
    ])
    const selection: EvidenceSelection = { nodeIds: ["bad", "a"] }
    const actual = await expectParity(workspaceId, runId, selection)
    expect(actual.missingNodeIds).toEqual(["bad"])
    expect(actual.items.map((item) => item.nodeId)).toEqual(["a"])
  })

  it("never calls RunRepository.getById", async () => {
    const { workspaceId, runId } = seedEvidenceRun()
    const expected = buildNodeEvidencePage(runs.getById(runId)!, { nodeIds: ["a"] }, () => false)
    const spy = vi.spyOn(runs, "getById")
    const actual = await service.getNodeEvidence(workspaceId, runId, { nodeIds: ["a"] })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected))
  })
})
