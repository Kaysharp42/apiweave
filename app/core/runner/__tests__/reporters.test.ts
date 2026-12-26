import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import type { FailureKind } from "@shared/types/FailureKind"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { LoadRun } from "@shared/types/LoadRun"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import { buildConsoleReport, buildHtmlReport, buildJUnitReport, failureKind, writeReport, type ReportInput, type ReportWorkflow, type SingleReportInput } from "../reporters"

// -------------------- A strict little XML reader --------------------

interface XmlElement {
  readonly name: string
  readonly attrs: Record<string, string>
  readonly children: XmlElement[]
  text: string
}

function decode(value: string): string {
  if (/&(?!(amp|lt|gt|quot|apos|#\d+);)/.test(value)) throw new Error(`bare & in ${JSON.stringify(value)}`)
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

/** Parses the subset JUnit uses and throws on anything not well-formed. */
function parseXml(xml: string): XmlElement {
  const body = xml.replace(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n/, "")
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(body)) throw new Error("control character in XML")
  const root: XmlElement = { name: "#root", attrs: {}, children: [], text: "" }
  const stack: XmlElement[] = [root]
  const token = /<(\/?)([A-Za-z][\w-]*)((?:\s+[\w-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy
  let match: RegExpExecArray | null
  let consumed = 0
  while ((match = token.exec(body)) !== null) {
    consumed = token.lastIndex
    const [, closing, name, rawAttrs, selfClosing, text] = match
    const top = stack[stack.length - 1]!
    if (text !== undefined) {
      top.text += decode(text)
      continue
    }
    if (closing === "/") {
      if (top.name !== name) throw new Error(`</${name}> closes <${top.name}>`)
      stack.pop()
      continue
    }
    const attrs: Record<string, string> = {}
    for (const [, key, value] of (rawAttrs ?? "").matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (key! in attrs) throw new Error(`duplicate attribute ${key}`)
      attrs[key!] = decode(value!)
    }
    const element: XmlElement = { name: name!, attrs, children: [], text: "" }
    top.children.push(element)
    if (selfClosing !== "/") stack.push(element)
  }
  if (consumed !== body.length) throw new Error(`unparsable XML at ${consumed}: ${body.slice(consumed, consumed + 40)}`)
  if (stack.length !== 1) throw new Error(`unclosed <${stack[stack.length - 1]!.name}>`)
  if (root.children.length !== 1 || root.text.trim() !== "") throw new Error("expected a single root element")
  return root.children[0]!
}

function all(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((child) => child.name === name)
}

// -------------------- Fixtures --------------------

function result(nodeId: string, overrides: Partial<RunResult> = {}): RunResult {
  return { nodeId, status: "passed", duration: 120, request: null, response: null, error: null, ...overrides }
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    runId: "run_1",
    workspaceId: "ws_1",
    workflowId: "wf_1",
    status: "completed",
    trigger: "manual",
    variables: {},
    results: [],
    nodeStatuses: {},
    startedAt: "2026-07-06T10:00:00.000Z",
    completedAt: "2026-07-06T10:00:05.000Z",
    duration: 5000,
    rev: 1,
    createdAt: "2026-07-06T10:00:00.000Z",
    updatedAt: "2026-07-06T10:00:05.000Z",
    ...overrides,
  }
}

const WORKFLOW: ReportWorkflow = {
  workflowId: "wf_1",
  name: "Users API",
  nodes: [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    { nodeId: "http_1", type: "http-request", label: "GET /users", position: { x: 1, y: 0 } },
    { nodeId: "check", type: "assertion", label: "Check users", position: { x: 2, y: 0 } },
    { nodeId: "end", type: "end", position: { x: 3, y: 0 } },
  ],
}

const FAILED_RUN = makeRun({
  status: "failed",
  failureMessage: "Workflow execution failed in 1 node",
  nodeStatuses: {
    start: { status: "passed" },
    http_1: { status: "passed" },
    check: { status: "failed", message: "Assertion failed: 1/2 rules failed" },
    end: { status: "skipped" },
  },
  results: [
    result("http_1", {
      duration: 250,
      // The stored shape a run leaves: the URL as sent, the run's own secret masked.
      request: { method: "GET", url: "https://api.example.com/users?page=2&token=<SECRET>" },
      response: { statusCode: 200, headers: { "set-cookie": "sid=abc" }, body: { token: "server-issued" } },
    }),
    result("check", {
      status: "failed",
      duration: 3,
      assertions: [
        {
          ruleIndex: 0, source: "status", path: "", operator: "equals", sourceNodeId: "http_1",
          expectedState: "literal", expectedType: "number", actualState: "present", actualType: "number",
          outcome: "pass", reasonCode: "passed",
        },
        {
          ruleIndex: 1, source: "prev", path: "body.items.length", operator: "gt", sourceNodeId: "http_1",
          expectedState: "literal", expectedType: "number", actualState: "present", actualType: "number",
          outcome: "fail", reasonCode: "comparison-failed",
        },
      ],
    }),
  ],
})

// -------------------- JUnit --------------------

describe("buildJUnitReport — one workflow run", () => {
  it("is well-formed JUnit: testsuites > testsuite > testcase, times in seconds", () => {
    const root = parseXml(buildJUnitReport({ kind: "run", run: FAILED_RUN, workflow: WORKFLOW }))
    expect(root.name).toBe("testsuites")
    expect(root.attrs).toMatchObject({ name: "Users API", tests: "2", failures: "1", errors: "0", skipped: "0", time: "5.000" })
    const [suite, ...rest] = all(root, "testsuite")
    expect(rest).toHaveLength(0)
    expect(suite!.attrs).toMatchObject({ name: "Users API", tests: "2", failures: "1", skipped: "0", time: "5.000", timestamp: "2026-07-06T10:00:00.000Z" })
    // Start and End are not tests.
    const cases = all(suite!, "testcase")
    expect(cases.map((c) => [c.attrs["classname"], c.attrs["name"], c.attrs["time"]])).toEqual([
      ["Users API", "GET /users", "0.250"],
      ["Users API", "Check users", "0.003"],
    ])
    expect(cases[0]!.children).toEqual([])
    const [failure] = all(cases[1]!, "failure")
    expect(failure!.attrs).toEqual({ message: "1 of 2 assertion rules failed", type: "AssertionError" })
    expect(failure!.text).toContain("Rule 2: prev body.items.length gt — fail (comparison-failed)")
    expect(failure!.text).not.toContain("Rule 1")
  })

  it("names the compared types when that is why a rule failed", () => {
    const run = makeRun({
      status: "failed",
      nodeStatuses: { http_1: { status: "passed" }, check: { status: "failed" } },
      results: [
        result("check", {
          status: "failed",
          assertions: [{
            ruleIndex: 0, source: "prev", path: "response.body.price", operator: "type", sourceNodeId: "http_1",
            expectedState: "literal", expectedType: "integer", actualState: "present", actualType: "string",
            outcome: "fail", reasonCode: "comparison-failed",
          }],
        }),
      ],
    })
    const input: ReportInput = { kind: "run", run, workflow: WORKFLOW }
    // The same sentence the canvas shows, and types only: no value from the response.
    const line = "Rule 1: prev response.body.price type — fail (comparison-failed: Expected integer, found string)"
    expect(buildJUnitReport(input)).toContain(line)
    expect(buildConsoleReport(input, false)).toContain(line)
    expect(buildHtmlReport(input)).toContain(line)
  })

  it("fails a run that failed, was cancelled or interrupted with no failed node, so CI never reads it as green", () => {
    for (const status of ["failed", "cancelled", "interrupted"] as const) {
      const root = parseXml(buildJUnitReport({ kind: "run", run: makeRun({ status, error: null }), workflow: WORKFLOW }))
      const [testCase] = all(all(root, "testsuite")[0]!, "testcase")
      expect(testCase!.attrs["name"]).toBe("Run")
      expect(all(testCase!, "failure")[0]!.attrs["message"]).toBe(`Run ${status}`)
    }
  })

  it("reports a node that never finished as skipped, and names nodes by id when the workflow is gone", () => {
    const run = makeRun({ status: "cancelled", nodeStatuses: { http_1: { status: "running" }, gone: "skipped" } })
    const root = parseXml(buildJUnitReport({ kind: "run", run, workflow: null }))
    const suite = all(root, "testsuite")[0]!
    expect(suite.attrs["name"]).toBe("wf_1")
    const cases = all(suite, "testcase")
    expect(cases.map((c) => c.attrs["name"])).toEqual(["http_1", "gone", "Run"])
    expect(all(cases[0]!, "skipped")[0]!.attrs["message"]).toBe("Did not finish (running)")
    expect(all(cases[1]!, "skipped")).toHaveLength(1)
  })

  it("names an unexpected status code over the stored error class", () => {
    const run = makeRun({
      status: "failed",
      nodeStatuses: { http_1: { status: "failed" } },
      results: [result("http_1", { status: "failed", error: "Node execution failed", expectedStatus: [200, 201], response: { statusCode: 404 } })],
    })
    const testCase = all(all(parseXml(buildJUnitReport({ kind: "run", run, workflow: WORKFLOW })), "testsuite")[0]!, "testcase")[0]!
    expect(all(testCase, "failure")[0]!.attrs["message"]).toBe("Status 404, expected 200 or 201")
  })

  it("lists a retrying node's attempts, and counts them on the console", () => {
    const run = makeRun({
      status: "failed",
      nodeStatuses: { http_1: { status: "failed" } },
      results: [
        result("http_1", {
          status: "failed",
          error: "Condition not met after 3 attempts",
          response: { statusCode: 202 },
          attempts: [{ statusCode: 202, duration: 5 }, { duration: 1, error: "Request timed out" }, { statusCode: 202, duration: 4 }],
        }),
      ],
    })
    const input: ReportInput = { kind: "run", run, workflow: WORKFLOW }
    const testCase = all(all(parseXml(buildJUnitReport(input)), "testsuite")[0]!, "testcase")[0]!
    expect(all(testCase, "failure")[0]!.attrs["message"]).toBe("Condition not met after 3 attempts")
    expect(all(testCase, "failure")[0]!.text).toContain("Attempts 3: 202, no response, 202")
    expect(buildConsoleReport(input, false)).toContain("GET /users  0.120s · 3 attempts")
  })

  it("escapes hostile names and messages, and drops characters XML cannot carry", () => {
    const hostile = `<script>"x" & 'y' ]]></testcase>\u0001`
    const workflow: ReportWorkflow = { ...WORKFLOW, name: hostile, nodes: [{ nodeId: "n", type: "http-request", label: hostile, position: { x: 0, y: 0 } }] }
    const run = makeRun({
      status: "failed",
      nodeStatuses: { n: { status: "failed" } },
      results: [result("n", { status: "failed", error: `boom\n${hostile}` })],
    })
    const xml = buildJUnitReport({ kind: "run", run, workflow })
    expect(xml).not.toContain("<script>")
    expect(xml).not.toContain("]]>")
    const root = parseXml(xml)
    const suite = all(root, "testsuite")[0]!
    const expected = hostile.replace("\u0001", "�")
    expect(suite.attrs["name"]).toBe(expected)
    const testCase = all(suite, "testcase")[0]!
    expect(testCase.attrs["name"]).toBe(expected)
    const failure = all(testCase, "failure")[0]!
    expect(failure.attrs["message"]).toBe(`boom\n${expected}`)
    expect(failure.text).toContain(expected)
  })
})

describe("buildJUnitReport — project run", () => {
  const projectRun: ProjectRun = {
    projectRunId: "prun_1",
    projectId: "proj_1",
    workspaceId: "ws-1",
    environmentId: null,
    status: "failed",
    startedAt: "2026-07-06T10:00:00.000Z",
    finishedAt: "2026-07-06T10:00:09.000Z",
    items: [
      { workflowId: "wf_1", workflowName: "Users API", continueOnFail: false, runId: "run_1", status: "failed", durationMs: 5000 },
      { workflowId: "wf_2", workflowName: "Orders API", continueOnFail: false, runId: null, status: "skipped", durationMs: null },
      { workflowId: "wf_3", workflowName: "Deleted run", continueOnFail: true, runId: "run_gone", status: "completed", durationMs: 10 },
    ],
  }

  it("has one testsuite per workflow, in run order, with never-run workflows as one skipped case", () => {
    const input: ReportInput = { kind: "project", projectName: "Checkout", projectRun, runs: [FAILED_RUN], workflows: [WORKFLOW] }
    const root = parseXml(buildJUnitReport(input))
    expect(root.attrs).toMatchObject({ name: "Checkout", tests: "4", failures: "1", skipped: "2" })
    const suites = all(root, "testsuite")
    expect(suites.map((s) => [s.attrs["name"], s.attrs["tests"], s.attrs["failures"], s.attrs["skipped"]])).toEqual([
      ["Users API", "2", "1", "0"],
      ["Orders API", "1", "0", "1"],
      ["Deleted run", "1", "0", "1"],
    ])
    expect(all(all(suites[1]!, "testcase")[0]!, "skipped")[0]!.attrs["message"]).toMatch(/stopped before this workflow/)
    expect(all(all(suites[2]!, "testcase")[0]!, "skipped")[0]!.attrs["message"]).toMatch(/deleted from history/)
    // The console counts the one that never ran as skipped, and no workflow twice.
    expect(buildConsoleReport(input, false)).toMatch(/^Workflows +3 +1 +1 +1$/m)
  })

  it("fails a failed workflow whose run is not stored, in every format", () => {
    const failedRun: ProjectRun = {
      ...projectRun,
      items: [
        { workflowId: "wf_1", workflowName: "Pruned run", continueOnFail: true, runId: "run_pruned", status: "failed", durationMs: 5000 },
        { workflowId: "wf_2", workflowName: "Workflow gone", continueOnFail: false, runId: null, status: "failed", durationMs: null },
      ],
    }
    const input: ReportInput = { kind: "project", projectName: "Checkout", projectRun: failedRun, runs: [], workflows: [] }
    const root = parseXml(buildJUnitReport(input))
    expect(root.attrs).toMatchObject({ tests: "2", failures: "2", skipped: "0" })
    for (const suite of all(root, "testsuite")) {
      expect(all(all(suite, "testcase")[0]!, "failure")[0]!.attrs["message"]).toMatch(/Workflow failed; its run record is unavailable/)
    }
    expect(buildHtmlReport(input)).toContain("<div><b>2</b>failed</div>")
    expect(buildConsoleReport(input, false)).toMatch(/Workflows\s+2\s+0\s+2\s+0/)
  })

  it("renders the same suites as HTML", () => {
    const html = buildHtmlReport({ kind: "project", projectName: "Checkout", projectRun, runs: [FAILED_RUN], workflows: [WORKFLOW] })
    expect(html.match(/<section>/g)).toHaveLength(3)
    expect(html.match(/<section class="failures">/g)).toHaveLength(1)
    expect(html).toContain("<h1>Checkout</h1>")
  })
})

// -------------------- HTML --------------------

describe("buildHtmlReport", () => {
  it("is one self-contained page: no script, no external asset", () => {
    const html = buildHtmlReport({ kind: "run", run: FAILED_RUN, workflow: WORKFLOW })
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true)
    expect(html).not.toMatch(/<script|<link|src=|https?:\/\/(?!api\.example\.com)/)
    expect(html).toContain("GET https://api.example.com/users?&lt;REDACTED&gt;")
    expect(html).toContain("Status 200")
    expect(html).toContain("Rule 2: prev body.items.length gt — fail (comparison-failed)")
  })

  it("escapes hostile names", () => {
    const hostile = `<img src=x onerror="alert(1)">`
    const html = buildHtmlReport({ kind: "run", run: makeRun({ nodeStatuses: { n: "passed" } }), workflow: { ...WORKFLOW, name: hostile, nodes: [{ nodeId: "n", type: "delay", label: hostile, position: { x: 0, y: 0 } }] } })
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;")
  })
})

// -------------------- Kinds of failure --------------------

describe("the kind of a failure", () => {
  it("is read from the stored result", () => {
    const failed = { ruleIndex: 0, source: "status", path: "", operator: "equals", sourceNodeId: "http_1", expectedState: "literal", expectedType: "number", actualState: "present", actualType: "number", outcome: "fail", reasonCode: "comparison-failed" } as const
    const cases: readonly (readonly [Partial<RunResult>, FailureKind])[] = [
      [{ assertions: [failed] }, "check"],
      [{ response: { statusCode: 200 }, expectedStatus: [201, 204] }, "status"],
      [{ response: { statusCode: 503 } }, "status"],
      // A SOAP fault or a retry leaves a class that says nothing; the status still does.
      [{ response: { statusCode: 500 }, error: "Node execution failed" }, "status"],
      [{ response: { statusCode: 200 }, error: "Node execution failed" }, "other"],
      [{ response: { statusCode: 404 }, expectedStatus: 404, error: "Response does not match the schema for status 404" }, "check"],
      [{ response: { status: "NOT_FOUND", statusCode: 5 }, error: "Node execution failed" }, "status"],
      [{ response: { status: "UNAVAILABLE", statusCode: 14 }, error: "Node execution failed" }, "no_answer"],
      [{ response: { status: "DEADLINE_EXCEEDED", statusCode: 4 }, error: "Node execution failed" }, "timeout"],
      [{}, "other"],
    ]
    for (const [overrides, kind] of cases) expect(failureKind(result("n", { status: "failed", ...overrides })), JSON.stringify(overrides)).toBe(kind)
  })

  it("groups the failed steps of the HTML report, the most common first, each linked to its row", () => {
    const nodes = ["a", "b", "c", "d"].map((nodeId) => ({ nodeId, type: "http-request" as const, label: `Step <${nodeId}>`, position: { x: 0, y: 0 } }))
    const run = makeRun({
      status: "failed",
      nodeStatuses: { a: "failed", b: "passed", c: "failed", d: "failed" },
      results: [
        result("a", { status: "failed", error: "Request timed out after 5s" }),
        result("b"),
        result("c", { status: "failed", response: { statusCode: 500 } }),
        result("d", { status: "failed", response: { statusCode: 404 } }),
      ],
    })
    const html = buildHtmlReport({ kind: "run", run, workflow: { ...WORKFLOW, nodes } })
    const section = /<section class="failures">[\s\S]*?<\/section>/.exec(html)![0]
    expect(section).toContain("<b>3 steps failed:</b> 2 unexpected status, 1 timed out")
    expect([...section.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map(([, row, name]) => [row, name])).toEqual([
      ["step-1-3", "Step &lt;c&gt;"],
      ["step-1-4", "Step &lt;d&gt;"],
      ["step-1-1", "Step &lt;a&gt;"],
    ])
    expect(html).toMatch(/id="step-1-3">\s*<td>Step &lt;c&gt;/)
  })

  it("leaves the list out when no step failed, also when the run was cancelled", () => {
    for (const status of ["completed", "cancelled"] as const) {
      expect(buildHtmlReport({ kind: "run", run: makeRun({ status, nodeStatuses: { http_1: "passed" } }), workflow: WORKFLOW })).not.toContain('class="failures"')
    }
  })
})

// -------------------- Exact output --------------------

describe("exact report text", () => {
  const SCRIPTED_WORKFLOW: ReportWorkflow = {
    ...WORKFLOW,
    nodes: [...WORKFLOW.nodes, { nodeId: "wait", type: "delay", position: { x: 4, y: 0 } }],
  }
  const rule = {
    sourceNodeId: "http_1", expectedState: "literal", expectedType: "object", actualState: "present", actualType: "object",
  } as const

  const SCRIPTED_RUN = makeRun({
    status: "running",
    error: null,
    nodeStatuses: { http_1: { status: "passed" }, check: { status: "failed" }, wait: "idle" },
    results: [
      result("http_1", {
        request: { url: "https://api.example.com/users" },
        response: { statusCode: 201 },
        assertions: [
          { ...rule, ruleIndex: 0, source: "status", path: "", operator: "equals", outcome: "pass", reasonCode: "passed", detail: "201" },
        ],
        scripts: [
          {
            phase: "preRequest", duration: 1, logs: ["before 1", "before 2"], error: "TypeError: x is undefined",
            tests: [{ name: "has id", passed: true }, { name: "quoted \"name\"", passed: false, error: "expected 1" }],
          },
          { phase: "postResponse", duration: 1, logs: ["after"], tests: [] },
        ],
      }),
      result("check", {
        status: "failed",
        error: null,
        assertions: [
          { ...rule, ruleIndex: 0, source: "prev", path: "body", operator: "matchesSchema", outcome: "fail", reasonCode: "schema-mismatch", schemaErrors: [{ path: "", message: "must be object" }, { path: "/id", message: "must be string" }] },
          { ...rule, ruleIndex: 1, source: "prev", path: "body.ok", operator: "equals", outcome: "pass", reasonCode: "passed" },
        ],
        scripts: [
          { phase: "postResponse", duration: 1, logs: ["checked"], error: "boom", tests: [{ name: "ok", passed: true }, { name: "bad", passed: false }] },
        ],
      }),
      result("orphan", { status: "skipped", duration: 0 }),
    ],
  })

  it("renders details, scripts, logs and schema errors byte for byte", () => {
    const input: ReportInput = { kind: "run", run: SCRIPTED_RUN, workflow: SCRIPTED_WORKFLOW }
    expect(buildJUnitReport(input)).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <testsuites name="Users API" tests="4" failures="1" errors="0" skipped="2" time="5.000">
        <testsuite name="Users API" id="0" tests="4" failures="1" errors="0" skipped="2" time="5.000" timestamp="2026-07-06T10:00:00.000Z">
          <testcase classname="Users API" name="GET /users" time="0.120">
            <system-out>before 1
      before 2
      after</system-out>
          </testcase>
          <testcase classname="Users API" name="Check users" time="0.120">
            <failure message="1 of 2 assertion rules failed" type="AssertionError">1 of 2 assertion rules failed
      Rule 1: prev body matchesSchema — fail (schema-mismatch)
        (root): must be object
        /id: must be string
      Post-response script error: boom
      Test "bad": failed — </failure>
            <system-out>checked</system-out>
          </testcase>
          <testcase classname="Users API" name="wait" time="0.000">
            <skipped message="Did not finish (idle)"/>
          </testcase>
          <testcase classname="Users API" name="orphan" time="0.000">
            <skipped/>
          </testcase>
        </testsuite>
      </testsuites>
      "
    `)
    expect(buildConsoleReport(input, false)).toMatchInlineSnapshot(`
      "Users API · running

      Users API · running · 5.000s
        ✔ GET /users   0.120s
        ✖ Check users  0.120s
            1 of 2 assertion rules failed
            Rule 1: prev body matchesSchema — fail (schema-mismatch)
              (root): must be object
              /id: must be string
            Post-response script error: boom
            Test "bad": failed — 
            > checked
        ○ wait         0.000s
            Did not finish (idle)
        ○ orphan       0.000s

                 total  passed  failed  skipped
      Workflows      1       0       1        0
      Steps          4       1       1        2
      Duration 5.000s
      "
    `)
    // HTML lists every case's details, so a passed node's show here.
    expect([...buildHtmlReport(input).matchAll(/<div class="(?:message|detail)">([^<]*)<\/div>|<pre class="logs">([^<]*)<\/pre>/g)].map((m) => m[1] ?? m[2])).toMatchInlineSnapshot(`
      [
        "https://api.example.com/users",
        "Status 201",
        "Rule 1: status equals — pass (passed: 201)",
        "Pre-request script error: TypeError: x is undefined",
        "Test &quot;has id&quot;: passed",
        "Test &quot;quoted \\&quot;name\\&quot;&quot;: failed — expected 1",
        "before 1
      before 2
      after",
        "1 of 2 assertion rules failed",
        "Rule 1: prev body matchesSchema — fail (schema-mismatch)",
        "  (root): must be object",
        "  /id: must be string",
        "Post-response script error: boom",
        "Test &quot;bad&quot;: failed — ",
        "checked",
        "Did not finish (idle)",
      ]
    `)
  })

  it("adds a skipped Run case to a live run with no failed node", () => {
    const input: ReportInput = { kind: "run", run: makeRun({ status: "pending", error: "Queued", duration: undefined, nodeStatuses: { http_1: "passed" } }), workflow: WORKFLOW }
    expect(buildJUnitReport(input)).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <testsuites name="Users API" tests="2" failures="0" errors="0" skipped="1" time="0.000">
        <testsuite name="Users API" id="0" tests="2" failures="0" errors="0" skipped="1" time="0.000" timestamp="2026-07-06T10:00:00.000Z">
          <testcase classname="Users API" name="GET /users" time="0.000"/>
          <testcase classname="Users API" name="Run" time="0.000">
            <skipped message="Queued"/>
          </testcase>
        </testsuite>
      </testsuites>
      "
    `)
    expect(buildConsoleReport(input, false)).toMatchInlineSnapshot(`
      "Users API · pending

      Users API · pending · 0.000s
        ✔ GET /users  0.000s
        ○ Run         0.000s
            Queued

                 total  passed  failed  skipped
      Workflows      1       0       1        0
      Steps          2       1       0        1
      Duration 0.000s
      "
    `)
  })
})

// -------------------- Repository run --------------------

describe("repository run — several projects", () => {
  const loginRun = (projectName: string, runId: string, status: Run["status"]): SingleReportInput => ({
    kind: "project",
    projectName,
    projectRun: {
      projectRunId: `prun_${runId}`,
      projectId: `proj_${runId}`,
      environmentId: null,
      status,
      startedAt: "2026-07-06T10:00:00.000Z",
      finishedAt: "2026-07-06T10:00:05.000Z",
      items: [{ workflowId: "wf_1", workflowName: "Login", continueOnFail: false, runId, status, durationMs: 5000 }],
    },
    runs: [makeRun({ runId, status, nodeStatuses: { http_1: "passed" } })],
    workflows: [WORKFLOW],
  })
  const input: ReportInput = {
    kind: "projects",
    title: "Acme QA",
    projects: [loginRun("Billing", "run_a", "completed"), loginRun("Shop", "run_b", "failed")],
  }

  it("flattens the suites in project order, each named after its project, under the workspace's name", () => {
    const root = parseXml(buildJUnitReport(input))
    expect(root.attrs["name"]).toBe("Acme QA")
    expect(all(root, "testsuite").map((suite) => suite.attrs["name"])).toEqual(["Billing: Login", "Shop: Login"])
    expect(buildHtmlReport(input)).toContain("<h1>Acme QA</h1>")
  })

  it("names a suite after its project even when only one project ran", () => {
    const root = parseXml(buildJUnitReport({ kind: "projects", title: "Acme QA", projects: [loginRun("Billing", "run_a", "completed")] }))
    expect(all(root, "testsuite").map((suite) => suite.attrs["name"])).toEqual(["Billing: Login"])
  })

  it("counts the projects in the summary, and calls nothing an iteration", () => {
    const text = buildConsoleReport(input, false)
    expect(text).toMatch(/Projects\s+2\s+1\s+1\s+0/)
    expect(text).not.toContain("Iterations")
    expect(text.split("\n")[0]).toBe("Acme QA · failed")
  })

  it("still counts iterations of a data-driven run as iterations", () => {
    const text = buildConsoleReport({ kind: "iterations", title: "Users API", iterations: [{ kind: "run", run: makeRun(), workflow: WORKFLOW }] }, false)
    expect(text).toMatch(/Iterations\s+1\s+1\s+0\s+0/)
    expect(text).not.toContain("Projects")
  })
})

// -------------------- What a report carries --------------------

describe("report contents", () => {
  it("carries no headers, bodies or variables, even when the stored run holds them", () => {
    const run = makeRun({
      ...FAILED_RUN,
      variables: { sessionToken: "variable-value" },
      results: FAILED_RUN.results.map((r) => ({ ...r, request: { ...(r.request as object), headers: { authorization: "Bearer request-header" }, body: "request-body" } })),
    })
    for (const report of [buildJUnitReport({ kind: "run", run, workflow: WORKFLOW }), buildHtmlReport({ kind: "run", run, workflow: WORKFLOW })]) {
      for (const value of ["sid=abc", "server-issued", "variable-value", "request-header", "request-body"]) {
        expect(report).not.toContain(value)
      }
    }
  })
})

describe("addresses in a report", () => {
  it("withholds every query and fragment, which run history keeps whole, because a report leaves the app", () => {
    const workflow: ReportWorkflow = {
      workflowId: "wf_1",
      name: "Sign-in",
      nodes: [
        { nodeId: "h1", type: "http-request", label: "Fetch", position: { x: 0, y: 0 } },
        { nodeId: "b1", type: "browser", label: "Landed", position: { x: 1, y: 0 } },
        { nodeId: "b2", type: "browser", label: "Heading", position: { x: 2, y: 0 } },
      ],
    }
    const run = makeRun({
      status: "failed",
      nodeStatuses: { h1: { status: "failed" }, b1: { status: "failed" }, b2: { status: "failed" } },
      results: [
        result("h1", { status: "failed", request: { method: "GET", url: "https://ada:pw@api.example.test/files?X-Signature=f00d&page=2" } }),
        result("b1", {
          status: "failed",
          browser: {
            action: "expect-url",
            url: "https://app.example.test/home?code=one-time-code#state=s1",
            expected: "https://app.example.test/dashboard?tab=all",
            actual: "https://app.example.test/home?code=one-time-code#state=s1",
          },
        }),
        result("b2", { status: "failed", browser: { action: "expect-text", url: "https://app.example.test/home", expected: "a?b#c", actual: "Home" } }),
      ],
    })
    const input: ReportInput = { kind: "run", run, workflow }
    for (const report of [buildConsoleReport(input, false), buildJUnitReport(input), buildHtmlReport(input)]) {
      for (const leaked of ["f00d", "page=2", "one-time-code", "state=s1", "tab=all", "ada", ":pw@"]) expect(report).not.toContain(leaked)
    }
    const console = buildConsoleReport(input, false)
    expect(console).toContain("GET https://api.example.test/files?<REDACTED>")
    expect(console).toContain('Expected: "https://app.example.test/dashboard?<REDACTED>"')
    expect(console).toContain('Found: "https://app.example.test/home?<REDACTED>#<REDACTED>"')
    expect(console).toContain("Page: https://app.example.test/home?<REDACTED>#<REDACTED>")
    // Only a page-address check's compared values are addresses; any other check's text is shown as compared.
    expect(console).toContain('Expected: "a?b#c"')
  })
})

describe("a failed browser step", () => {
  const workflow: ReportWorkflow = {
    workflowId: "wf_1",
    name: "Web login",
    nodes: [
      { nodeId: "b1", type: "browser", label: "Open login", position: { x: 0, y: 0 } },
      { nodeId: "b2", type: "browser", label: "Check heading", position: { x: 1, y: 0 } },
    ],
  }
  const run = makeRun({
    status: "failed",
    nodeStatuses: { b1: { status: "passed" }, b2: { status: "failed" } },
    results: [
      result("b1", { browser: { action: "navigate", url: "https://dev.example.com/login", title: "Sign in" } }),
      result("b2", {
        status: "failed",
        error: "Browser step: the text of getByRole('heading') did not equal the expected text within 2s",
        browser: {
          action: "expect-text",
          url: "https://dev.example.com/home",
          expected: "Dashboard",
          actual: "Welcome back",
          detail: "playwright-call-log",
          ariaSnapshot: "- heading \"page-content\" [level=1]",
          screenshotArtifactId: "art_1",
        },
      }),
    ],
  })
  const input: ReportInput = { kind: "run", run, workflow }
  const evidence = (runId: string, nodeId: string) =>
    runId === "run_1" && nodeId === "b2" ? [{ screenshot: "evidence/run 1/b2.jpg", ariaSnapshot: "evidence/run 1/b2.aria.yml" }] : undefined

  it("says what it expected, what it found and on which page, in every format", () => {
    const lines = ['Expected: "Dashboard"', 'Found: "Welcome back"', "Page: https://dev.example.com/home"]
    const console = buildConsoleReport(input, false)
    const failure = all(all(parseXml(buildJUnitReport(input)), "testsuite")[0]!, "testcase")[1]!.children[0]!
    const html = buildHtmlReport(input)
    for (const line of lines) {
      expect(console).toContain(`      ${line}\n`)
      expect(failure.text).toContain(line)
      expect(html).toContain(`<div class="detail">${line.replace(/"/g, "&quot;")}</div>`)
    }
    // The passed step's page is not a failure detail.
    expect(console).not.toContain("/login")
  })

  it("never inlines the page's content: Playwright's log, the ARIA snapshot or the screenshot", () => {
    for (const report of [buildConsoleReport(input, false, evidence), buildJUnitReport(input, evidence), buildHtmlReport(input, evidence)]) {
      for (const value of ["playwright-call-log", "page-content", "art_1", "base64"]) expect(report).not.toContain(value)
    }
  })

  it("links the evidence files: on the console, as JUnit attachments, and as a screenshot in HTML", () => {
    expect(buildConsoleReport(input, false, evidence)).toContain(
      "      Screenshot: evidence/run 1/b2.jpg\n      ARIA snapshot: evidence/run 1/b2.aria.yml\n",
    )
    const failed = all(all(parseXml(buildJUnitReport(input, evidence)), "testsuite")[0]!, "testcase")[1]!
    expect(all(failed, "system-out")[0]!.text).toBe("[[ATTACHMENT|evidence/run 1/b2.jpg]]\n[[ATTACHMENT|evidence/run 1/b2.aria.yml]]")
    const html = buildHtmlReport(input, evidence)
    expect(html).toContain('<img class="shot" src="evidence/run%201/b2.jpg"')
    expect(html).toContain('<a href="evidence/run%201/b2.aria.yml">ARIA snapshot</a>')
    expect(html).not.toMatch(/<script|<link/)
  })

  it("names no evidence when none was written", () => {
    expect(buildConsoleReport(input, false)).not.toContain("Screenshot:")
    expect(buildJUnitReport(input)).not.toContain("ATTACHMENT")
    expect(buildHtmlReport(input)).not.toContain("<img")
  })

  it("links a passed step's evidence too: the console names it, JUnit attaches it, HTML shows it", () => {
    const passed = (runId: string, nodeId: string) =>
      runId === "run_1" && nodeId === "b1" ? [{ screenshot: "evidence/run 1/b1.jpg" }] : undefined
    expect(buildConsoleReport(input, false, passed)).toContain("      Screenshot: evidence/run 1/b1.jpg\n")
    const first = all(all(parseXml(buildJUnitReport(input, passed)), "testsuite")[0]!, "testcase")[0]!
    expect(all(first, "system-out")[0]!.text).toBe("[[ATTACHMENT|evidence/run 1/b1.jpg]]")
    expect(buildHtmlReport(input, passed)).toContain('<img class="shot" src="evidence/run%201/b1.jpg"')
  })

  it("makes an absolute evidence path a file:// URL, so a report on another drive can still link it", () => {
    const drive = (runId: string, nodeId: string) =>
      runId === "run_1" && nodeId === "b2" ? [{ screenshot: "D:/ev/run 1/b2.jpg", ariaSnapshot: "D:/ev/run 1/b2.aria.yml" }] : undefined
    const html = buildHtmlReport(input, drive)
    expect(html).toContain('<img class="shot" src="file:///D:/ev/run%201/b2.jpg"')
    expect(html).toContain('<a href="file:///D:/ev/run%201/b2.jpg">Screenshot</a>')
    expect(html).toContain('<a href="file:///D:/ev/run%201/b2.aria.yml">ARIA snapshot</a>')
    expect(html).not.toContain("%3A")

    const absolute = (runId: string, nodeId: string) =>
      runId === "run_1" && nodeId === "b2" ? [{ screenshot: "/abs/run 1/b2.jpg" }] : undefined
    expect(buildHtmlReport(input, absolute)).toContain('<img class="shot" src="file:///abs/run%201/b2.jpg"')
  })
})

describe("a passed browser step", () => {
  it("shows its evidence note with no other browser line in every format", () => {
    const note = "The page was still waiting for the server when this step ended."
    const workflow: ReportWorkflow = {
      workflowId: "wf_1",
      name: "Web login",
      nodes: [{ nodeId: "b1", type: "browser", label: "Click Send", position: { x: 0, y: 0 } }],
    }
    const run = makeRun({
      status: "completed",
      nodeStatuses: { b1: { status: "passed" } },
      results: [
        result("b1", {
          status: "passed",
          browser: { action: "click", url: "https://app.example.test/secret-page", evidenceNote: note },
        }),
      ],
    })
    const input: ReportInput = { kind: "run", run, workflow }
    const consoleReport = buildConsoleReport(input, false)
    expect(consoleReport).toContain(`      ${note}\n`)
    expect(consoleReport).not.toContain("https://app.example.test/secret-page")
    const junit = buildJUnitReport(input)
    const testCase = all(all(parseXml(junit), "testsuite")[0]!, "testcase")[0]!
    expect(all(testCase, "system-out")[0]?.text).toContain(note)
    expect(junit).not.toContain("https://app.example.test/secret-page")
    const html = buildHtmlReport(input)
    expect(html).toContain(`<div class="detail">${note}</div>`)
    expect(html).not.toContain("https://app.example.test/secret-page")
  })
})

describe("evidence of a called workflow", () => {
  const workflow: ReportWorkflow = {
    workflowId: "wf_1",
    name: "Checkout",
    nodes: [
      { nodeId: "call", type: "workflow", label: "Login flow", position: { x: 0, y: 0 } },
      { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
    ],
  }
  const run = makeRun({
    status: "failed",
    nodeStatuses: { call: { status: "failed" } },
    results: [result("call", { status: "failed", error: "Sub-workflow Login failed in 1 node(s)" })],
  })
  const input: ReportInput = { kind: "run", run, workflow }
  // A forEach call's two iterations and a nested call: several entries, one test case.
  const evidence = (runId: string, nodeId: string) =>
    runId === "run_1" && nodeId === "call"
      ? [
          { ariaSnapshot: "evidence/child_1/check.aria.yml", step: "Login › Check heading" },
          { screenshot: "evidence/child_2/check.jpg", ariaSnapshot: "evidence/child_2/check.aria.yml", step: "Login › Check heading" },
          { screenshot: "evidence/grand_1/pay.jpg", step: "Pay › Pay now" },
        ]
      : undefined

  it("names each called step in the console, one line per file", () => {
    const console = buildConsoleReport(input, false, evidence)
    expect(console).toContain("      ARIA snapshot (Login › Check heading): evidence/child_1/check.aria.yml\n")
    expect(console).toContain("      Screenshot (Login › Check heading): evidence/child_2/check.jpg\n")
    expect(console).toContain("      ARIA snapshot (Login › Check heading): evidence/child_2/check.aria.yml\n")
    expect(console).toContain("      Screenshot (Pay › Pay now): evidence/grand_1/pay.jpg\n")
  })

  it("puts a screenshot first among JUnit attachments, whatever the entry order", () => {
    const testCase = all(all(parseXml(buildJUnitReport(input, evidence)), "testsuite")[0]!, "testcase")[0]!
    const lines = all(testCase, "system-out")[0]!.text.split("\n")
    expect(lines).toEqual([
      "[[ATTACHMENT|evidence/child_2/check.jpg]]",
      "[[ATTACHMENT|evidence/grand_1/pay.jpg]]",
      "[[ATTACHMENT|evidence/child_1/check.aria.yml]]",
      "[[ATTACHMENT|evidence/child_2/check.aria.yml]]",
    ])
  })

  it("links every file in HTML, labelled by step, and shows each screenshot", () => {
    const html = buildHtmlReport(input, evidence)
    expect(html).toContain('<a href="evidence/child_1/check.aria.yml">ARIA snapshot (Login › Check heading)</a>')
    expect(html).toContain('<a href="evidence/child_2/check.jpg">Screenshot (Login › Check heading)</a>')
    expect(html).toContain('<a href="evidence/grand_1/pay.jpg">Screenshot (Pay › Pay now)</a>')
    expect(html.match(/<img class="shot"/g)).toHaveLength(2)
  })
})

describe("writeReport", () => {
  it("writes the chosen format to the given path", async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "apiweave-report-"))
    try {
      const file = path.join(dir, "junit.xml")
      await writeReport(file, "junit", { kind: "run", run: FAILED_RUN, workflow: WORKFLOW })
      expect(parseXml(await fs.promises.readFile(file, "utf8")).name).toBe("testsuites")
      await writeReport(file, "html", { kind: "run", run: FAILED_RUN, workflow: WORKFLOW })
      expect(await fs.promises.readFile(file, "utf8")).toMatch(/^<!DOCTYPE html>/)
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })
})

// -------------------- Load run --------------------

describe("load run reports", () => {
  const latency = { minMs: 5, meanMs: 40, p50Ms: 30, p90Ms: 80, p95Ms: 120, p99Ms: 300, maxMs: 450 }
  const loadRun: LoadRun = {
    loadRunId: "load_1",
    workspaceId: "ws_1",
    workflowId: "wf_1",
    status: "failed",
    startedAt: "2026-07-06T10:00:00.000Z",
    completedAt: "2026-07-06T10:00:10.000Z",
    durationMs: 10_000,
    iterationCount: 200,
    settings: { concurrency: 8, durationMs: null, rampUpMs: 2000, thresholds: ["p95<100", "errors<1%"] },
    nodeStats: [
      { nodeId: "a", label: "GET <users>", type: "http-request", count: 200, errorCount: 4, errorRate: 0.02, latency, throughput: 20 },
    ],
    firstFailures: {},
    breachedThresholds: ["GET <users>: p95<100 (got 120ms)"],
  }
  const input: ReportInput = { kind: "load", title: "Users API", loadRun }

  it.each([
    ["completed", /^Workflows +1 +1 +0 +0$/m],
    ["cancelled", /^Workflows +1 +0 +1 +0$/m],
  ] as const)("counts a %s load run that no step failed as a workflow that ran", (status, summary) => {
    const clean: LoadRun = { ...loadRun, status, nodeStats: loadRun.nodeStats.map((stats) => ({ ...stats, errorCount: 0, errorRate: 0 })), breachedThresholds: [] }

    expect(buildConsoleReport({ kind: "load", title: "Users API", loadRun: clean }, false)).toMatch(summary)
  })

  it("adds a latency table to the HTML report, escaped", () => {
    const html = buildHtmlReport(input)
    expect(html).toContain("<h2>Latency")
    expect(html).toContain("200 iterations · concurrency 8 · ramp-up 2.000s")
    for (const column of ["p50", "p90", "p95", "p99", "Throughput"]) expect(html).toContain(`<th class="num">${column}</th>`)
    expect(html).toContain("<td class=\"num\">120</td>")
    expect(html).toContain("20.00/s")
    expect(html).toContain("2%")
    expect(html).toContain("GET &lt;users&gt;")
    expect(html).toContain("1 breached")
  })

  it("lists the node and a failing Thresholds case in JUnit, and the table on the console", () => {
    const xml = parseXml(buildJUnitReport(input))
    const cases = all(all(xml, "testsuite")[0]!, "testcase")
    expect(cases.map((c) => c.attrs["name"])).toEqual(["GET <users>", "Thresholds"])
    expect(all(cases[0]!, "failure")).toHaveLength(1)
    expect(all(cases[1]!, "failure")[0]!.text).toContain("p95<100")
    const text = buildConsoleReport(input, false)
    expect(text).toMatch(/Latency/)
    expect(text).toMatch(/GET <users>\s+200\s+4\s+2%\s+5\s+40\s+30\s+80\s+120\s+300\s+450\s+20.00\/s/)
    expect(text).toContain("Thresholds breached: 1")
  })
})

describe("extractor warnings in reports", () => {
  it("shows them on a passed step in console, JUnit and HTML without counting a failure", () => {
    const run = makeRun({
      nodeStatuses: { http_1: { status: "passed" } },
      results: [
        result("http_1", {
          extractorOutcomes: [
            { producerNodeId: "http_1", variableName: "token", path: "response.body.access_token", matched: false, observedType: null, keptEarlierValue: true },
          ],
        }),
      ],
    })
    const input: ReportInput = { kind: "run", run, workflow: WORKFLOW }
    const line = "No value for token at response.body.access_token. It had an earlier value."

    expect(buildConsoleReport(input, false)).toContain(line)
    expect(buildHtmlReport(input)).toContain(line)
    const junit = parseXml(buildJUnitReport(input))
    expect(junit.attrs["failures"]).toBe("0")
    const testCase = all(all(junit, "testsuite")[0]!, "testcase")[0]!
    expect(all(testCase, "failure")).toHaveLength(0)
    expect(all(testCase, "system-out")[0]!.text).toContain(line)
  })
})
