import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { generateId } from "../../id"
import { failureKind } from "../../runner/reporters"
import type { RunResult } from "@shared/types/RunResult"
import { runCli } from "../cli"
import type { FinishedRun } from "../program"

/*
 * A secret may be a word that the program uses itself, as a field name or as a
 * value of its own. The run must then go as with any other secret: only texts
 * show `<SECRET>`.
 */

const WORDS = ["test", "status", "fail", "node", "passed", "true", "null", "run", "body", "error", "response", "results", "nodeId", "string", "equals", "check", "wf_child"]
const ELSEWHERE = "zq9-occurs-nowhere"
/** Every word, as text a person wrote and a tested system sends. */
const SAID = WORDS.join(" ")

let server: http.Server
let baseUrl: string

beforeAll(async () => {
  server = http.createServer((request, response) => {
    request.resume()
    response
      .writeHead(200, { "content-type": "application/json", "x-status": "test" })
      .end(JSON.stringify({ status: "test", tests: "node", node: "run", test: 1, passed: true, fail: null, said: SAID }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

function project(): string {
  const at = { position: { x: 0, y: 0 } }
  const request = (nodeId: string, config: object = {}) => ({
    nodeId, type: "http-request", label: `${nodeId} ${SAID}`, ...at,
    config: { method: "GET", url: "{{env.baseUrl}}/", headers: [{ key: "X-Word", value: "{{secrets.WORD}}" }], continueOnFail: true, ...config },
  })
  const flow = (workflowId: string, nodes: { nodeId: string }[]) => ({
    workflowId,
    name: `${workflowId} ${SAID}`,
    variables: { said: SAID, status: "test" },
    nodes,
    edges: nodes.slice(1).map((node, index) => ({
      edgeId: `e${index}`, source: nodes[index]!.nodeId, target: node.nodeId, ...(nodes[index]!.nodeId === "check" ? { sourceHandle: "fail" } : {}),
    })),
    tags: [],
    selectedEnvironmentId: "env",
  })
  const start = { nodeId: "start", type: "start", ...at }
  const end = { nodeId: "end", type: "end", ...at }
  return JSON.stringify({
    schemaVersion: "2.0",
    type: "aweproject",
    project: { projectId: "prj", name: "Words", workflowOrder: [{ workflowId: "wf_main", order: 0, enabled: true, continueOnFail: true }] },
    workflows: [
      flow("wf_main", [
        start,
        request("ask", {
          extractors: { found: "response.body.status" },
          scripts: { postResponse: `const said = aw.variables.get("said"); console.log(said); aw.test(said, () => {}); aw.test("breaks", () => { throw new Error(said) })` },
        }),
        { nodeId: "check", type: "assertion", ...at, config: { assertions: [{ source: "prev", path: "response.body.status", operator: "equals", expectedValue: "something else" }] } },
        { nodeId: "call", type: "workflow", ...at, config: { targetWorkflowId: "wf_child" } },
        end,
      ]),
      flow("wf_child", [start, request("child", { scripts: { postResponse: `aw.test("breaks", () => { throw new Error("no") })` } }), end]),
    ],
    environments: [{ environmentId: "env", name: "Env", description: null, scopeType: "workspace", scopeId: "ws", variables: {}, swaggerDocUrl: null }],
    secretReferences: [],
    metadata: { exportedAt: "2026-10-07T00:00:00.000Z", schemaVersion: "2.0", workflowCount: 2, environmentCount: 1, secretReferenceCount: 0 },
  })
}

interface Stored {
  readonly runId: string
  readonly results: readonly RunResult[]
}

interface Outcome {
  readonly code: number
  readonly stderr: string
  /** The runs as they were stored. */
  readonly stored: Stored[]
  readonly printed: string
  readonly junit: string
  readonly html: string
}

async function run(secret: string, ...flags: string[]): Promise<Outcome> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-words-"))
  fs.writeFileSync(path.join(dir, "words.aweproject"), project())
  let printed = ""
  let stderr = ""
  let stored: Stored[] = []
  const output = {
    options: {},
    help: "",
    prepare: async () => ({
      pictures: undefined,
      write: async ({ repositories, workspaceId }: FinishedRun) => {
        stored = [...repositories.runs.listByWorkspace(workspaceId).items].sort((a, b) => a.workflowId.localeCompare(b.workflowId))
      },
    }),
  }
  const code = await runCli(
    ["run", "words.aweproject", "--var", `baseUrl=${baseUrl}`, "-r", "cli,junit,html", "--reporter-junit-export", "junit.xml", "--reporter-html-export", "report.html", ...flags],
    {
      env: { APIWEAVE_SECRET_WORD: secret },
      cwd: dir,
      stdout: { write: (text: string) => (printed += text) },
      stderr: { write: (text: string) => (stderr += text) },
    },
    { name: "apiweave", version: "0", output },
  )
  const read = (file: string): string => (fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), "utf8") : `no ${file}: ${code} ${stderr}`)
  return { code, stderr, stored, printed, junit: read("junit.xml"), html: read("report.html") }
}

/** What differs between two invocations whatever the secret is. */
const CHANGING = /^(?:runId|workspaceId|parentRunId|projectRunId|selectedEnvironmentId|startedAt|completedAt|createdAt|updatedAt|duration|date)$/

const results = (outcome: Outcome): RunResult[] => outcome.stored.flatMap((entry) => [...entry.results])

/** Every value of `value`, by its path. */
function leaves(value: unknown, at = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (value === null || typeof value !== "object") return out.set(at, value)
  for (const [name, entry] of Object.entries(value)) if (!CHANGING.test(name)) leaves(entry, `${at}.${name}`, out)
  return out
}

/** Where a person's or a tested system's text stands in a stored run, or a sentence made of one. */
const TEXT = /\.(?:errorKind|variables|response\.(?:body|headers)|request\.(?:headers|body)|scripts\.\d+\.(?:logs|tests\.\d+\.(?:name|error))|results\.\d+\.error|nodeStatuses\.\w+\.(?:error|message)|assertions\.\d+\.(?:path|detail)|extractorOutcomes\.\d+\.path|secretRefs|subWorkflow\.(?:workflowName|outputVariableNames))(?:\.|$)/

/** A report without what changes by itself. */
const settled = (report: string): string =>
  report.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "T").replace(/\b(?:run_)?[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, "ID").replace(/\d+(?:\.\d+)? ?(?:ms|s)\b|time="[\d.]+"/g, "TIME")

/** The elements of a report and their classes, and the counts and kinds JUnit gives: all of it but the text. */
const skeleton = (report: string): string[] =>
  report.match(/<\/?[a-z][\w-]*(?: class="[^"]*")?|\b(?:tests|failures|errors|skipped|type)="[^"]*"/g) ?? []

describe("a run whose secret is a word the program uses", () => {
  let usual: Outcome

  beforeAll(async () => {
    usual = await run(ELSEWHERE)
  })

  it("is the run this file means to make", () => {
    expect([usual.code, usual.stderr]).toEqual([1, ""])
    expect(usual.stored).toHaveLength(3)
    expect(JSON.stringify(usual.stored)).toContain('"passed"')
    expect(JSON.stringify(usual.stored)).toContain('"failed"')
    expect(usual.junit).toContain("<failure")
    expect(results(usual).map((result) => result.nodeId)).toEqual(expect.arrayContaining(["ask", "check", "call", "child"]))
  })

  it.each(WORDS)("goes the same with the secret %s", async (word) => {
    const got = await run(word)
    expect([got.code, got.stderr]).toEqual([usual.code, usual.stderr])

    const before = leaves(usual.stored)
    const after = leaves(got.stored)
    // Elsewhere than in texts, the same paths and the same values.
    const fixed = (values: Map<string, unknown>): [string, unknown][] => [...values].filter(([at]) => !TEXT.test(at))
    expect(fixed(after)).toEqual(fixed(before))
    // The kind of a failure is read back from the error's text.
    expect(results(got).map(failureKind)).toEqual(results(usual).map(failureKind))

    expect(skeleton(got.junit)).toEqual(skeleton(usual.junit))
    expect(skeleton(got.html)).toEqual(skeleton(usual.html))
    expect(settled(got.printed).split("\n")).toHaveLength(settled(usual.printed).split("\n").length)
  }, 30_000)

  it("hides the word where somebody else chose it, names included", async () => {
    const ask = results(await run("status")).find((result) => result.nodeId === "ask") as unknown as { response: { body: object; headers: object; statusCode: number }; scripts: { tests: unknown[] }[] }
    expect(ask.response.statusCode).toBe(200)
    expect(ask.scripts[0]!.tests).toHaveLength(2)
    expect(Object.keys(ask.response.body)).toContain("<SECRET>")
    expect(Object.keys(ask.response.body)).not.toContain("status")
    expect(Object.keys(ask.response.headers)).toContain("x-<SECRET>")
  }, 30_000)

  it("keeps the ids of the run, also when the secret is a part of them", async () => {
    // Every id made these days begins like this.
    const got = await run(generateId().slice(0, 4))
    expect([got.code, got.stderr]).toEqual([usual.code, ""])
    const call = results(got).find((result) => result.nodeId === "call")!
    expect(got.stored.map((entry) => entry.runId)).toContain(call.subWorkflow!.runId)
  }, 30_000)

  it("keeps the results when the secret is a part of their times", async () => {
    const got = await run(new Date().toISOString().slice(0, 4))
    expect([got.code, got.stderr]).toEqual([usual.code, ""])
    const kept = (outcome: Outcome): unknown[] => results(outcome).map((result) => [result.nodeId, result.status, (result.response as { statusCode?: number } | null | undefined)?.statusCode])
    expect(kept(got)).toEqual(kept(usual))
  }, 30_000)

  it("names a step without a label by its id, also when the secret is that id", async () => {
    expect((await run("check")).junit).toContain('name="check"')
  }, 30_000)

  // SAID is in labels and names, which no step reads, so only the report's own masking hides it.
  it("leaves a secret out of every report of a load run", async () => {
    const flags = ["--workflow", "wf_main", "--concurrency", "2", "-n", "3"]
    const reports = (outcome: Outcome): string => outcome.printed + outcome.junit + outcome.html
    expect(reports(await run(ELSEWHERE, ...flags))).toContain(SAID)
    expect(reports(await run(SAID, ...flags))).not.toContain(SAID)
  }, 60_000)

  it.each(WORDS)("makes the same load run with the secret %s", async (word) => {
    const flags = ["--workflow", "wf_main", "--concurrency", "2", "-n", "3"]
    const [before, got] = [await run(ELSEWHERE, ...flags), await run(word, ...flags)]
    expect(before.junit).toContain("<testcase")
    expect([got.code, got.stderr]).toEqual([before.code, before.stderr])
    expect(skeleton(got.junit)).toEqual(skeleton(before.junit))
    expect(skeleton(got.html)).toEqual(skeleton(before.html))
  }, 60_000)
})
