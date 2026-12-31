import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { FOOTAGE_MIME } from "@shared/browser/footage_file"
import { ArtifactFiles } from "../artifact_files"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, USAGE, runCli } from "../cli"
import type { CliProgram, FinishedRun, ProjectToRun, RunStart } from "../program"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../runner/__tests__/browser_test_channel"
import { FootageRecorder } from "../../runner/browser/footage"

/*
 * A program built on the CLI, invented here: it has a name of its own and
 * `--note <file>`, one more thing `run` writes. Whoever builds on `runCli`
 * relies on what these tests hold.
 */

const APP = path.join(__dirname, "..", "..", "..")
const FIXTURE = path.join(__dirname, "..", "__fixtures__", "smoke.aweproject")
const TOKEN = "s3cr3t-fixture-token"
const HELP = "      --note <file>               Write a note about the run\n"

let server: http.Server
let baseUrl: string
let received: number
/** Told of each request to `/hang`, which is never answered. */
let onHang: () => void
let dir: string
let starts: RunStart[]
let runs: FinishedRun[]

beforeAll(async () => {
  server = http.createServer((request, response) => {
    received += 1
    if (request.url?.startsWith("/hang") === true) return onHang()
    if (request.url === "/login") {
      response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Sign in</title>
<label for="email">Email</label><input id="email">
<button onclick="document.querySelector('p').textContent='Ask your admin'">Help</button><p></p>`)
      return
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: request.url === "/health.json" ? "ok" : "down" }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
  received = 0
  onHang = () => undefined
  starts = []
  runs = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-program-"))
})

/** `looks` is called in `write`, while the run's records and pictures are still there. */
function acme(looks: (run: FinishedRun) => void = () => undefined, pictures = false): CliProgram {
  return {
    name: "acme-check",
    version: "3.2.1",
    output: {
      options: { note: { type: "string" } },
      help: HELP,
      prepare: async (start) => {
        starts.push(start)
        const note = start.options.values["note"]
        if (typeof note !== "string") return undefined
        const target = path.resolve(start.io.cwd, note)
        if (fs.existsSync(target)) throw new Error(`--note: ${note} is there already, ${TOKEN}`)
        return {
          pictures,
          write: async (run) => {
            runs.push(run)
            looks(run)
            fs.writeFileSync(target, run.mask(run.input.kind))
          },
        }
      },
    },
  }
}

async function run(argv: readonly string[], program: CliProgram, stop?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(
    argv,
    {
      env: { APIWEAVE_SECRET_API_TOKEN: TOKEN, APIWEAVE_SECRET_OTHER: "qa@example.com" },
      cwd: dir,
      stdout: { write: (text: string) => (stdout += text) },
      stderr: { write: (text: string) => (stderr += text) },
      ...(stop === undefined ? {} : { stop }),
    },
    program,
  )
  return { code, stdout, stderr }
}

const smoke = (url = baseUrl, ...more: string[]): string[] => ["run", FIXTURE, "--var", `baseUrl=${url}`, ...more]
const noted = (): boolean => fs.existsSync(path.join(dir, "note.txt"))

describe("a program built on the CLI", () => {
  it("has its own name, version, help and option beside those of run", async () => {
    const program = acme()

    expect((await run(["--help"], program)).stdout).toBe(`${USAGE.replace("Usage: apiweave run", "Usage: acme-check run")}\n${HELP}`)
    expect((await run(["--version"], program)).stdout).toBe("3.2.1\n")
    expect(await run(["walk"], program)).toMatchObject({ code: EXIT_USAGE, stderr: expect.stringContaining("acme-check: unknown command 'walk'") as string })
    expect(starts).toEqual([])
  })

  it("is asked before the tests run, and writes after them what they left, unmasked", async () => {
    const plain = await run(smoke(baseUrl, "--env", "CI"), acme())
    expect(plain).toMatchObject({ code: EXIT_PASSED, stderr: "" })
    expect(runs).toEqual([])

    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { project: { name: string } }
    project.project.name = `Shop ${TOKEN}`
    fs.writeFileSync(path.join(dir, "named.aweproject"), JSON.stringify(project))
    let stored: string | undefined
    const result = await run(
      ["run", "named.aweproject", "--env", "CI", "--var", `baseUrl=${baseUrl}`, "-r", "html", "-n", "2", "--note", "note.txt"],
      acme(({ input, repositories }) => {
        const [first] = input.kind === "iterations" ? input.iterations : []
        stored = first?.kind === "project" ? repositories.runs.getById(first.runs[0]!.runId)?.status : undefined
      }),
    )

    expect(result).toMatchObject({ code: EXIT_PASSED, stderr: "" })
    expect(starts[1]).toMatchObject({ usesBrowser: false, ci: undefined, workflows: [{ name: "Health check" }] })
    const [only] = runs
    expect(only).not.toHaveProperty("options")
    expect(only).toMatchObject({
      input: { kind: "iterations", title: `Shop ${TOKEN}` },
      plan: [{ name: "Health check", enabled: true, selected: true, reason: null }],
      passed: true,
      rows: 2,
      environment: { name: "CI" },
      overriddenVariables: ["baseUrl"],
      repository: undefined,
      file: { type: "aweproject" },
      pictures: undefined,
      browsers: [],
      secrets: [TOKEN, "qa@example.com"],
    })
    expect(only!.mask(only!.input)).toMatchObject({ title: "Shop <SECRET>" })
    expect(stored).toBe("completed")
    expect(fs.readFileSync(path.join(dir, "note.txt"), "utf8")).toBe("iterations")
    expect(fs.readFileSync(path.join(dir, "apiweave-report.html"), "utf8")).toContain("acme-check 3.2.1")
  })

  it("is told of browser steps in a called workflow, not of those in a disabled one", async () => {
    const at = { position: { x: 0, y: 0 } }
    const workflow = (workflowId: string, step: object): object => ({
      workflowId, name: workflowId, description: "", variables: {}, tags: [], selectedEnvironmentId: null,
      nodes: [{ nodeId: "start", type: "start", ...at }, { nodeId: "step", ...at, ...step }],
      edges: [{ edgeId: "e1", source: "start", target: "step" }],
    })
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { project: { workflowOrder: unknown[] }; workflows: object[]; environments: unknown[] }
    project.workflows = [
      workflow("wf_call", { type: "workflow", config: { targetWorkflowId: "wf_web" } }),
      workflow("wf_web", { type: "browser", config: { action: "navigate", url: "http://127.0.0.1:1/" } }),
    ]
    const usesBrowser = async (callEnabled: boolean): Promise<boolean> => {
      project.project.workflowOrder = [{ workflowId: "wf_call", order: 0, enabled: callEnabled }, { workflowId: "wf_web", order: 1, enabled: false }]
      if (!callEnabled) project.workflows.push(workflow("wf_api", { type: "delay", config: { duration: 1 } }))
      fs.writeFileSync(path.join(dir, "web.aweproject"), JSON.stringify(project))
      // Refused by `prepare`, so that no browser starts.
      fs.writeFileSync(path.join(dir, "note.txt"), "")
      expect((await run(["run", "web.aweproject", "--note", "note.txt"], acme())).code).toBe(EXIT_USAGE)
      return starts.at(-1)!.usesBrowser
    }

    expect(await usesBrowser(true)).toBe(true)
    expect(await usesBrowser(false)).toBe(false)
  })

  it("is not told of browser steps that no edge leads to", async () => {
    const at = { position: { x: 0, y: 0 } }
    const workflow = (workflowId: string, nodes: object[], edges: [string, string][]): object => ({
      workflowId, name: workflowId, description: "", variables: {}, tags: [], selectedEnvironmentId: null,
      nodes: [{ nodeId: "start", type: "start", ...at }, ...nodes.map((node) => ({ ...node, ...at }))],
      edges: edges.map(([source, target]) => ({ edgeId: `${source}-${target}`, source, target })),
    })
    const wait = { nodeId: "wait", type: "delay", config: { duration: 1 } }
    const click = { nodeId: "click", type: "browser", config: { action: "navigate", url: "http://127.0.0.1:1/" } }
    const call = { nodeId: "call", type: "workflow", config: { targetWorkflowId: "wf_web" } }
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { project: { workflowOrder: unknown[] }; workflows: object[] }
    project.project.workflowOrder = [{ workflowId: "wf_root", order: 0, enabled: true }, { workflowId: "wf_web", order: 1, enabled: false }]
    project.workflows = [
      workflow("wf_root", [wait, click, call], [["start", "wait"]]),
      workflow("wf_web", [click], [["start", "click"]]),
    ]
    fs.writeFileSync(path.join(dir, "loose.aweproject"), JSON.stringify(project))
    fs.writeFileSync(path.join(dir, "note.txt"), "")

    // Refused by `prepare`, so that no browser starts.
    await run(["run", "loose.aweproject", "--note", "note.txt"], acme())

    expect(starts[0]!.usesBrowser).toBe(false)
  })

  it("is held to the tests' own files as run is, and passes --allow-file on", async () => {
    const outside = path.join(fs.realpathSync(dir), "private.txt")
    fs.writeFileSync(outside, "private")
    fs.mkdirSync(path.join(dir, "tests"))
    const at = { position: { x: 0, y: 0 } }
    const config = { method: "POST", url: `${baseUrl}/health.json`, bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value: outside, active: true }] }
    const nodes = [{ nodeId: "start", type: "start", ...at }, { nodeId: "send", type: "http-request", ...at, config }]
    const workflow = { workflowId: "wf_send", name: "Send", nodes, edges: [{ edgeId: "e", source: "start", target: "send" }], variables: {}, tags: [] }
    fs.writeFileSync(path.join(dir, "tests", "send.json"), JSON.stringify({ workflow }))
    const send = ["run", "tests/send.json", "--note", "note.txt"]

    const refused = await run(send, acme())

    expect(refused).toMatchObject({ code: EXIT_USAGE, stderr: expect.stringContaining("acme-check: Run not started, and nothing was sent.") as string })
    expect([received, starts.length, noted()]).toEqual([0, 0, false])
    expect(await run([...send, "--allow-file", "private.txt"], acme())).toMatchObject({ code: EXIT_PASSED, stderr: "" })
    expect([received, noted()]).toEqual([1, true])
  })

  it.each([
    ["where", "w", "-w"],
    ["env", undefined, "--env"],
  ] as const)("rejects an output option that reuses %s or its short letter before parsing", async (name, short, conflict) => {
    const program = acme()
    const options = { [name]: { type: "string" as const, ...(short === undefined ? {} : { short }) } }
    await expect(run(["--help"], { ...program, output: { ...program.output!, options } })).rejects.toThrow(`acme-check: run already uses ${conflict}`)
    expect(received).toBe(0)
  })

  it.each([
    ["a project without --workflow", ["-c", "1", "-n", "1"], "load mode runs one workflow"],
    ["no iteration count or duration", ["-w", "Health check", "-c", "1"], "load mode needs --iteration-count"],
    ["more iterations than a load run takes", ["-w", "Health check", "-c", "1", "-n", "100001"], "A load run needs between 1 and 100000 iterations."],
    ["a malformed proxy before a missing workflow", ["--proxy", "http://a:%xx@127.0.0.1:1", "-c", "1"], "URI malformed"],
  ])("is not asked to prepare a load run that is refused for %s", async (_reason, args, message) => {
    const result = await run(smoke(baseUrl, ...args), acme())

    expect(result).toMatchObject({ code: EXIT_USAGE, stderr: expect.stringContaining(message) as string })
    expect(starts).toEqual([])
  })

  it("is not asked to prepare a load run of browser steps", async () => {
    const steps = [{ nodeId: "start", type: "start" }, { nodeId: "open", type: "browser", config: { action: "navigate", url: "http://127.0.0.1:1/" } }]
    const nodes = steps.map((node) => ({ ...node, position: { x: 0, y: 0 } }))
    fs.writeFileSync(path.join(dir, "web.json"), JSON.stringify({ workflow: { workflowId: "wf_web", name: "Web", nodes, edges: [{ edgeId: "e", source: "start", target: "open" }], variables: {}, tags: [] } }))

    const result = await run(["run", "web.json", "-c", "1", "-n", "1"], acme())

    expect(result).toMatchObject({ code: EXIT_USAGE, stderr: "acme-check: A load run cannot run a workflow with browser steps.\n" })
    expect(starts).toEqual([])
  })

  it.each([
    ["a test run", []],
    ["a load run", ["-w", "Health check", "-c", "1", "-n", "2"]],
  ])("writes %s whose report cannot be written, and exits 2", async (_kind, args) => {
    // A folder is no file.
    const result = await run(smoke(baseUrl, ...args, "-r", "junit", "--reporter-junit-export", ".", "--note", "note.txt"), acme())

    expect(result).toMatchObject({ code: EXIT_USAGE, stderr: expect.stringContaining("acme-check: EISDIR") as string })
    expect(runs).toMatchObject([{ passed: true }])
    expect(noted()).toBe(true)
  })

  it("reports both errors when the report and the output fail", async () => {
    const result = await run(smoke(baseUrl, "--reporter-junit-export", ".", "--note", "note.txt"), acme(() => {
      throw new Error(`no room for ${TOKEN}`)
    }))

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toMatch(/^acme-check: the run was not written: no room for <SECRET>\nacme-check: EISDIR/)
  })

  it("survives a thrown value that has no text", async () => {
    const nothing = (): never => {
      throw Object.create(null) as Error
    }

    expect(await run(smoke(baseUrl, "--note", "note.txt"), acme(nothing))).toMatchObject({ code: EXIT_PASSED, stderr: "acme-check: the run was not written: an error that cannot be shown\n" })
    expect(await run(smoke(), { name: "acme-check", version: "1", output: { options: {}, help: "", prepare: async () => nothing() } })).toMatchObject({ code: EXIT_USAGE, stderr: "acme-check: an error that cannot be shown\n" })
  })

  it("writes also when the run is stopped, and says what did not run", async () => {
    const stop = new AbortController()
    onHang = () => stop.abort()

    const result = await run(smoke(`${baseUrl}/hang`, "-n", "3", "--note", "note.txt"), acme(), stop.signal)

    expect(result).toMatchObject({ code: EXIT_FAILED, stderr: "acme-check: stopped early; the reports hold what ran until then\n" })
    expect(runs).toMatchObject([{ passed: false, input: { iterations: [{ projectRun: { status: "cancelled" } }] } }])
    expect(noted()).toBe(true)
  })

  it("writes also when the run was stopped before anything ran", async () => {
    const result = await run(smoke(baseUrl, "--note", "note.txt"), acme(), AbortSignal.abort())

    expect([result.code, received]).toEqual([EXIT_FAILED, 0])
    expect(runs).toMatchObject([{ passed: false, input: { kind: "project", projectRun: { status: "cancelled" } } }])
  })

  it("stops everything with code 2 when prepare throws", async () => {
    fs.writeFileSync(path.join(dir, "note.txt"), "")

    const result = await run(smoke(baseUrl, "--note", "note.txt", "-r", "junit"), acme())

    expect(result).toEqual({ code: EXIT_USAGE, stdout: "", stderr: "acme-check: --note: note.txt is there already, <SECRET>\n" })
    expect(received).toBe(0)
    expect(runs).toEqual([])
    expect(fs.existsSync(path.join(dir, "apiweave-report.xml"))).toBe(false)
  })

  it.each([
    ["passed", "", EXIT_PASSED],
    ["failed", "/down", EXIT_FAILED],
  ])("leaves the exit code of a %s run alone when write throws, and masks what it says", async (_outcome, suffix, code) => {
    const result = await run(smoke(baseUrl + suffix, "--note", "note.txt"), acme(() => {
      throw new Error(`no room for ${TOKEN}`)
    }))

    expect(result).toMatchObject({ code, stderr: "acme-check: the run was not written: no room for <SECRET>\n" })
  })

  it("refuses a Node.js that is too old, under its own name", () => {
    const script = `
Object.defineProperty(process, "versions", { value: { ...process.versions, node: "22.14.0" } })
require("node:tls").getCACertificates = undefined
require(${JSON.stringify(path.join(APP, "core", "cli", "node_version.ts"))}).requireNodeVersion("acme-check", "acme-check")
console.log("ran")
`
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--require", "tsx/cjs", "-e", script], { cwd: APP, encoding: "utf8" })

    expect([status, stdout]).toEqual([EXIT_USAGE, ""])
    expect(stderr).toBe("acme-check: found Node.js 22.14.0, but acme-check needs Node.js 22.15 or newer (on the 23 line, 23.10 or newer).\n")
  }, 30_000)

  /** The program as a process of its own. `prepare` is its source; the run's requests go to `url`. */
  async function asProcess(prepare: string, url: string): Promise<{ code: unknown; stderr: string }> {
    const entry = path.join(dir, "entry.cjs")
    const sources = (file: string): string => JSON.stringify(path.join(APP, "core", "cli", file))
    fs.writeFileSync(entry, `
const fs = require("node:fs")
const { runCli } = require(${sources("cli.ts")})
const { runAsProcess } = require(${sources("main.ts")})
const never = () => new Promise(() => {})
const note = (run) => fs.writeFileSync(${JSON.stringify(path.join(dir, "note.txt"))}, String(run.passed))
const output = { options: {}, help: "", prepare: ${prepare} }
runAsProcess("acme-check", (argv, io) => runCli(argv, io, { name: "acme-check", version: "1", output }))
`)
    const child = spawn(process.execPath, ["--require", "tsx/cjs", entry, "run", FIXTURE, "--var", `baseUrl=${url}`], {
      cwd: APP,
      env: { ...process.env, APIWEAVE_SECRET_API_TOKEN: TOKEN },
    })
    let stderr = ""
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()))
    onHang = () => void child.kill("SIGINT")
    const code = await new Promise((resolve) => child.on("close", resolve))
    return { code, stderr }
  }

  it.skipIf(process.platform === "win32")("writes when its process is told to stop by a signal", async () => {
    const { code, stderr } = await asProcess("async () => ({ pictures: false, write: async (run) => note(run) })", `${baseUrl}/hang`)

    expect([code, stderr]).toEqual([EXIT_FAILED, "acme-check: stopped early; the reports hold what ran until then\n"])
    expect(fs.readFileSync(path.join(dir, "note.txt"), "utf8")).toBe("false")
  }, 30_000)

  it.each([
    ["prepare", "never", "", ""],
    ["write after a failed test", "async () => ({ pictures: false, write: run => { note(run); return never() } })", "/down", "false"],
    ["write after a passed test", "async () => ({ pictures: false, write: run => { note(run); return never() } })", "", "true"],
  ])("does not exit 0 when %s never finishes", async (_where, prepare, suffix, expected) => {
    const { code, stderr } = await asProcess(prepare, baseUrl + suffix)

    expect([code, stderr]).toEqual([EXIT_FAILED, ""])
    if (expected === "") expect(received).toBe(0)
    else expect(fs.readFileSync(path.join(dir, "note.txt"), "utf8")).toBe(expected)
  }, 30_000)

  it.skipIf(process.platform === "win32")("does not exit 0 when write never finishes after Ctrl+C", async () => {
    const { code, stderr } = await asProcess("async () => ({ pictures: false, write: run => { note(run); return never() } })", `${baseUrl}/hang`)

    expect([code, stderr]).toEqual([EXIT_FAILED, ""])
    expect(fs.readFileSync(path.join(dir, "note.txt"), "utf8")).toBe("false")
  }, 30_000)
})

describe("pickProjects", () => {
  const REPOSITORY = path.join(__dirname, "..", "__fixtures__", "workspace-repo")
  let asked: (readonly ProjectToRun[])[]

  beforeEach(() => {
    asked = []
  })

  /** A program like `acme`, whose output picks projects and remembers every list it was given. */
  function picking(picked: readonly string[]): CliProgram {
    return {
      name: "acme-check",
      version: "3.2.1",
      output: {
        options: {},
        help: "",
        prepare: async () => ({
          pictures: false,
          write: async (run) => {
            runs.push(run)
          },
        }),
        pickProjects: (_options, projects) => {
          asked.push(projects)
          return new Set(picked)
        },
      },
    }
  }

  const repo = (url = baseUrl, ...more: string[]): string[] => ["run", REPOSITORY, "--env", "CI", "--var", `baseUrl=${url}`, ...more]

  it("runs only the picked project, and marks the others filtered", async () => {
    const result = await run(repo(baseUrl), picking(["prj_shop"]))

    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stderr).toContain("acme-check: runs 1 of the 2 projects")
    expect(asked).toEqual([[{ projectId: "prj_billing", workflows: 1 }, { projectId: "prj_shop", workflows: 2 }]])
    expect(received).toBe(2)
    expect(runs).toMatchObject([{
      passed: true,
      input: { kind: "projects", projects: [{ kind: "project", projectName: "Shop API" }] },
    }])
    expect(runs[0]!.plan.find(({ name }) => name === "List invoices")).toMatchObject({ selected: false, reason: "filtered", enabled: true })
  })

  it("runs none and still writes when none is picked", async () => {
    const result = await run(repo(baseUrl, "--reporter", "junit,html"), picking([]))

    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toBe(0)
    expect(runs).toMatchObject([{ passed: true, input: { kind: "projects", projects: [] } }])
    expect(fs.existsSync(path.join(dir, "apiweave-report.xml"))).toBe(true)
    expect(fs.existsSync(path.join(dir, "apiweave-report.html"))).toBe(true)
  })

  it("says nothing about runs when all are picked", async () => {
    const result = await run(repo(baseUrl), picking(["prj_billing", "prj_shop"]))

    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toBe(3)
    expect(result.stderr).not.toContain("acme-check: runs")
  })

  it("is not asked when a project, a workflow or a file names what runs", async () => {
    const cases = [
      [repo(baseUrl, "--project", "Shop API"), 2, "Shop API · completed"],
      [repo(baseUrl, "--workflow", "Health check"), 1, "Health check · completed"],
      [["run", FIXTURE, "--env", "CI", "--var", `baseUrl=${baseUrl}`], 1, "CLI smoke · completed"],
    ] as const
    for (const [argv, requests, title] of cases) {
      received = 0
      const result = await run(argv, picking([]))
      expect(result.code).toBe(EXIT_PASSED)
      expect(result.stdout.split("\n")[0]).toBe(title)
      expect(received).toBe(requests)
    }
    expect(asked).toEqual([])
  })

  it("ignores a picked id that is in no project", async () => {
    const result = await run(repo(baseUrl), picking(["prj_nope"]))

    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toBe(0)
    expect(runs).toMatchObject([{ passed: true, input: { kind: "projects", projects: [] } }])
  })
})

describe("the pictures of a program built on the CLI", () => {
  let channel: Awaited<ReturnType<typeof findTestBrowser>>

  beforeAll(async () => {
    channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  /** Opens the page, clicks, and types a secret's value that no step looks up. */
  function webWorkflow(): string {
    const steps = [
      { action: "navigate", url: `${baseUrl}/login` },
      { action: "click", locator: { kind: "role", role: "button", name: "Help" } },
      { action: "fill", locator: { kind: "label", value: "Email" }, value: "qa@example.com" },
    ]
    const nodes = [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      ...steps.map((config, index) => ({ nodeId: `b${index + 1}`, type: "browser", label: `b${index + 1}`, position: { x: 0, y: 0 }, config })),
    ]
    const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
    fs.writeFileSync(path.join(dir, "web.json"), JSON.stringify({ workflow: { workflowId: "wf_web", name: "Web", nodes, edges, variables: {}, tags: [] } }))
    return "web.json"
  }

  it("are screenshots and footage, without the secrets it was given", async (context) => {
    if (channel === undefined) return context.skip()
    const seen: Record<string, unknown> = {}

    const result = await run(
      ["run", webWorkflow(), "--browser", channel, "--note", "note.txt"],
      acme(({ input, pictures, browsers }) => {
        const files: ArtifactFiles = pictures!
        const { run: ran } = input as Extract<typeof input, { kind: "run" }>
        const [, click, fill] = ran.results.map((step) => step.browser!)
        const mimes = (): unknown[] => [click!.screenshotArtifactId, click!.footageArtifactId].map((id) => files.get(id!)?.mime)
        seen["browsers"] = browsers.length
        seen["click"] = mimes()
        seen["fill"] = [fill!.footageArtifactId, files.whySkipped(ran.runId, "b3")]
        seen["dropped"] = [files.droppedFootage, files.dropFootage(), files.droppedFootage, ...mimes()]
      }, true),
    )

    expect(result).toMatchObject({ code: EXIT_PASSED, stderr: "" })
    expect(starts[0]!.usesBrowser).toBe(true)
    expect(seen).toEqual({
      browsers: 1,
      click: ["image/jpeg", FOOTAGE_MIME],
      fill: [undefined, "secret_on_page"],
      dropped: [false, true, true, "image/jpeg", undefined],
    })
  }, BROWSER_TEST_TIMEOUT_MS)

  it("record nothing when the program does not ask for them", async (context) => {
    if (channel === undefined) return context.skip()
    const record = vi.spyOn(FootageRecorder, "start")
    context.onTestFinished(() => record.mockRestore())

    await run(["run", webWorkflow(), "--browser", channel, "--note", "note.txt"], acme())

    expect(record).not.toHaveBeenCalled()
    expect(runs[0]!.pictures).toBeUndefined()
  }, BROWSER_TEST_TIMEOUT_MS)

  it("lose their footage before anything else on a full disk", (context) => {
    const files = new ArtifactFiles()
    context.onTestFinished(() => files.remove())
    const footage = files.save({ mime: FOOTAGE_MIME, body: Buffer.from("moving") })
    const full = vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" })
    })
    context.onTestFinished(() => full.mockRestore())

    const screenshot = files.save({ mime: "image/jpeg", body: Buffer.from("still") })

    expect([files.get(footage), files.get(screenshot)?.mime, files.droppedFootage]).toEqual([undefined, "image/jpeg", true])
    expect(() => files.save({ mime: FOOTAGE_MIME, body: Buffer.from("more") })).toThrow("the disk is full")
  })
})
