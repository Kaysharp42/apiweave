import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import type { TLSSocket } from "node:tls"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactFiles } from "../artifact_files"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, runCli } from "../cli"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../runner/__tests__/browser_test_channel"
import { fixture, fixturePath, startConnectProxy } from "../../runner/__tests__/network_test_servers"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { openBundle } from "./bundle_reader"

// The desktop's run limit, small enough for a test to pass it.
vi.mock("@shared/constants/storageLimits", async (original) => {
  const limits = await original<typeof import("@shared/constants/storageLimits")>()
  return { ...limits, DEFAULT_STORAGE_SETTINGS: { ...limits.DEFAULT_STORAGE_SETTINGS, runsPerWorkflow: 1 } }
})

const PASSWORD = "cli-pass-4821"

let channel: BrowserChannel | undefined
let server: http.Server
let baseUrl: string
let secureServer: https.Server
let secureUrl: string
let heading = "Dashboard"
let dir: string

function page(request: http.IncomingMessage, response: http.ServerResponse): void {
  if (request.url === "/hang") return
  if (request.url === "/login") {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Sign in</title>
<label for="email">Email</label><input id="email">
<label for="pw">Password</label><input id="pw" type="password">
<button onclick="location.href='/home'">Sign in</button>`)
  } else {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Home</title><h1>${heading}</h1>`)
  }
}

async function listen(target: http.Server): Promise<number> {
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve))
  return (target.address() as AddressInfo).port
}

// The servers come first so `afterAll` always has them to close.
beforeAll(async () => {
  server = http.createServer(page)
  baseUrl = `http://127.0.0.1:${await listen(server)}`
  // Signed by the test CA, which no browser trusts: a dev server's self-signed certificate.
  secureServer = https.createServer({ cert: fixture("server.pem"), key: fixture("server.key") }, page)
  secureUrl = `https://127.0.0.1:${await listen(secureServer)}`
  channel = await findTestBrowser()
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  secureServer.closeAllConnections()
  await new Promise((resolve) => secureServer.close(resolve))
})

beforeEach(() => {
  heading = "Dashboard"
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-browser-"))
  const role = (name: string, value: string): Record<string, unknown> => ({ kind: "role", role: name, name: value })
  const steps = [
    { action: "navigate", url: "{{env.BASE_URL}}/login" },
    { action: "fill", locator: role("textbox", "Email"), value: "{{env.TEST_EMAIL}}" },
    { action: "fill", locator: { kind: "label", value: "Password" }, value: "{{secrets.TEST_PASSWORD}}" },
    { action: "click", locator: role("button", "Sign in") },
    { action: "expect-text", locator: { kind: "role", role: "heading" }, text: "Dashboard", match: "equals", timeoutMs: 2000 },
  ]
  const nodes = [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    ...steps.map((config, index) => ({ nodeId: `b${index + 1}`, type: "browser", label: `${config.action} ${index + 1}`, position: { x: 0, y: 0 }, config })),
    { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
  ]
  const workflow = {
    workflowId: "wf_web",
    name: "Web login",
    description: "",
    nodes,
    edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })),
    variables: {},
    tags: [],
    selectedEnvironmentId: null,
  }
  fs.writeFileSync(path.join(dir, "web.json"), JSON.stringify({ workflow }))
})

async function run(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(argv, {
    env: { APIWEAVE_SECRET_TEST_PASSWORD: PASSWORD },
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
  })
  return { code, stdout, stderr }
}

describe("apiweave run with browser steps", () => {
  it("rejects an unknown --browser", async () => {
    const result = await run(["run", "web.json", "--browser", "webkit"])
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("--browser must be chrome, msedge, chromium or firefox")
  })

  it("refuses a needs-review step before launching a browser", async () => {
    const nodes = [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      {
        nodeId: "b1",
        type: "browser",
        label: "upload the invoice",
        position: { x: 0, y: 0 },
        config: {
          action: "needs-review",
          reason: "upload",
          locator: { kind: "label", value: "Invoice" },
        },
      },
      { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
    ]
    const workflow = {
      workflowId: "wf_needs_review",
      name: "Needs review",
      description: "",
      nodes,
      edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })),
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    }
    fs.writeFileSync(path.join(dir, "needs-review.json"), JSON.stringify({ workflow }))

    const result = await run(["run", "needs-review.json"])

    expect(result.code).toBe(EXIT_FAILED)
    expect(result.stdout).toContain("needs review")
    expect(result.stdout).toContain("upload the invoice (upload)")
  })

  it.each(["delivery-unproven", "input-before-recorder"] as const)(
    "refuses a locator-less %s needs-review step before launching a browser",
    async (reason) => {
      const nodes = [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "b1",
          type: "browser",
          label: "the recording gap",
          position: { x: 0, y: 0 },
          config: { action: "needs-review", reason },
        },
        { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
      ]
      const workflow = {
        workflowId: `wf_needs_review_${reason}`,
        name: "Needs review",
        description: "",
        nodes,
        edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })),
        variables: {},
        tags: [],
        selectedEnvironmentId: null,
      }
      fs.writeFileSync(path.join(dir, `needs-review-${reason}.json`), JSON.stringify({ workflow }))

      const result = await run(["run", `needs-review-${reason}.json`])

      expect(result.code).toBe(EXIT_FAILED)
      expect(result.stderr).toBe("")
      expect(result.stdout).toContain("needs review")
      expect(result.stdout).toContain(`the recording gap (${reason})`)
    },
  )

  it("passes, then fails with exit 1 once the page changes", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    const argv = ["run", "web.json", "--browser", channel!, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=ada@example.com"]

    const passed = await run(argv)
    expect(passed.stderr).toBe("")
    expect(passed.code).toBe(EXIT_PASSED)

    heading = "Something else"
    const reports = ["--reporter", "cli,junit,html", "--reporter-junit-export", "reports/junit.xml", "--reporter-html-export", "reports/report.html"]
    const failed = await run([...argv, "--evidence-dir", "evidence", ...reports])
    expect(failed.code).toBe(EXIT_FAILED)
    expect(failed.stdout).toContain("Browser step: the text of getByRole('heading') did not equal the expected text within 2s")
    expect(failed.stdout).toContain('      Expected: "Dashboard"\n      Found: "Something else"\n')

    // Every step's screenshot and ARIA snapshot, passed or failed, one folder per run, linked from every report.
    const [runDir, ...others] = fs.readdirSync(path.join(dir, "evidence"))
    expect(others).toEqual([])
    expect(fs.readdirSync(path.join(dir, "evidence", runDir!)).sort()).toEqual([
      "b1.aria.yml", "b1.jpg", "b2.aria.yml", "b2.jpg", "b3.aria.yml", "b3.jpg",
      "b4.aria.yml", "b4.jpg", "b5.aria.yml", "b5.jpg",
    ])
    const shot = fs.readFileSync(path.join(dir, "evidence", runDir!, "b5.jpg"))
    expect(shot.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
    expect(fs.readFileSync(path.join(dir, "evidence", runDir!, "b5.aria.yml"), "utf8")).toContain("Something else")
    expect(failed.stdout).toContain(`      Screenshot: evidence/${runDir}/b5.jpg\n      ARIA snapshot: evidence/${runDir}/b5.aria.yml\n`)
    // A passed step's evidence is linked too.
    expect(failed.stdout).toContain(`      Screenshot: evidence/${runDir}/b1.jpg\n      ARIA snapshot: evidence/${runDir}/b1.aria.yml\n`)
    expect(fs.readFileSync(path.join(dir, "reports", "junit.xml"), "utf8")).toContain(`[[ATTACHMENT|evidence/${runDir}/b5.jpg]]`)
    const html = fs.readFileSync(path.join(dir, "reports", "report.html"), "utf8")
    expect(html).toContain(`<img class="shot" src="../evidence/${runDir}/b5.jpg"`)
    // The browser that really started, with its version.
    expect(html).toMatch(/<footer class="meta">Ran with APIWeave CLI \S+ · Node\.js \S+ · [^<]+ · [A-Z][\w ]+ \d+\.[\d.]+<\/footer>/)

    const everything = [
      failed.stdout,
      failed.stderr,
      ...["reports/junit.xml", "reports/report.html", ...[1, 2, 3, 4, 5].map((step) => `evidence/${runDir}/b${step}.aria.yml`)].map((file) =>
        fs.readFileSync(path.join(dir, file), "utf8"),
      ),
    ]
    for (const text of everything) expect(text).not.toContain(PASSWORD)
  })

  it("writes every iteration's screenshots, past the app's run history limit, and leaves no temporary files", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    const temporary = path.join(dir, "tmp")
    fs.mkdirSync(temporary)
    for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temporary)
    context.onTestFinished(() => void vi.unstubAllEnvs())
    const result = await run([
      "run", "web.json", "--browser", channel!, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=ada@example.com",
      "--iteration-count", "2", "--evidence-dir", "evidence",
    ])
    expect(result.code).toBe(EXIT_PASSED)
    const evidence = path.join(dir, "evidence")
    const shots = fs.readdirSync(evidence).map((runDir) => fs.readdirSync(path.join(evidence, runDir)).filter((file) => file.endsWith(".jpg")).length)
    expect(shots).toEqual([5, 5])
    expect(result.stderr).toBe("")
    expect(fs.readdirSync(temporary).filter((name) => name.startsWith("apiweave-run-"))).toEqual([])
  })

  it("passes and says how many screenshots are missing when they cannot be stored", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    const save = vi.spyOn(ArtifactFiles.prototype, "save").mockImplementation(() => {
      throw new Error("ENOSPC: no space left on device")
    })
    context.onTestFinished(() => save.mockRestore())
    const result = await run([
      "run", "web.json", "--browser", channel!, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=ada@example.com", "--evidence-dir", "evidence",
    ])
    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stderr).toBe("apiweave: browser steps without a screenshot in --evidence-dir: 5\n")
    expect(result.stdout).toContain("The screenshot could not be stored.")
  })

  it("gives a wrong status, a refused connection, a timeout and a missing element a kind each", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) return context.skip()
    const unused = http.createServer()
    const closedPort = await listen(unused)
    await new Promise((resolve) => unused.close(resolve))
    const request = (config: object): object => ({ type: "http-request", config: { method: "GET", continueOnFail: true, ...config } })
    const steps = [
      request({ url: `${baseUrl}/home`, expectedStatus: 201 }),
      request({ url: `http://127.0.0.1:${closedPort}/` }),
      request({ url: `${baseUrl}/hang`, timeout: 1 }),
      { type: "browser", config: { action: "navigate", url: `${baseUrl}/home` } },
      { type: "browser", config: { action: "click", locator: { kind: "role", role: "button", name: "Pay" }, timeoutMs: 500 } },
    ]
    const nodes = [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      ...steps.map((step, index) => ({ nodeId: `n${index + 1}`, label: `Step ${index + 1}`, position: { x: 0, y: 0 }, ...step })),
    ]
    const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
    const workflow = { workflowId: "wf_kinds", name: "Kinds", description: "", nodes, edges, variables: {}, tags: [], selectedEnvironmentId: null }
    fs.writeFileSync(path.join(dir, "kinds.json"), JSON.stringify({ workflow }))

    expect((await run(["run", "kinds.json", "--browser", channel, "-r", "html"])).code).toBe(EXIT_FAILED)
    expect(fs.readFileSync(path.join(dir, "apiweave-report.html"), "utf8")).toContain(
      "<b>4 steps failed:</b> 1 unexpected status, 1 no answer, 1 timed out, 1 page element not found",
    )
  })

  it("opens a page whose certificate is not trusted only with --insecure, through --proxy", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    const proxy = await startConnectProxy()
    try {
      const argv = ["run", "web.json", "--browser", channel!, "--var", `BASE_URL=${secureUrl}`, "--var", "TEST_EMAIL=ada@example.com", "--proxy", proxy.url]

      const refused = await run(argv)
      expect(refused.code).toBe(EXIT_FAILED)
      expect(refused.stdout).toMatch(/✖ navigate 1/)

      const insecure = await run([...argv, "--insecure"])
      expect(insecure.stdout).toContain("✔ expect-text 5")
      expect(insecure.code).toBe(EXIT_PASSED)
      // The pages went through the proxy, as requests do.
      expect(proxy.tunnels).toContain(new URL(secureUrl).host)
    } finally {
      await proxy.close()
    }
  })

  it("presents --client-cert to a server that requires one", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    // The server's certificate is signed by the test CA, which no browser
    // trusts: --insecure stands in for the CA trust the browser cannot be
    // given (see core/runner/browser/network.ts), so the client certificate is
    // the only thing that differs between the two runs.
    const mtls = https.createServer(
      { cert: fixture("server.pem"), key: fixture("server.key"), ca: fixture("ca.pem"), requestCert: true, rejectUnauthorized: true },
      (request, response) => {
        const peer = (request.socket as TLSSocket).getPeerCertificate()
        const client = peer && "subject" in peer && peer.subject ? peer.subject.CN : "anonymous"
        response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>mTLS</title><h1>${client}</h1>`)
      },
    )
    const port = await listen(mtls)
    const url = `https://127.0.0.1:${port}/`
    const nodes = [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "b1", type: "browser", label: "open the page", position: { x: 0, y: 0 }, config: { action: "navigate", url: "{{env.MTLS_URL}}" } },
      {
        nodeId: "b2",
        type: "browser",
        label: "the client certificate is accepted",
        position: { x: 0, y: 0 },
        config: { action: "expect-text", locator: { kind: "role", role: "heading" }, text: "apiweave-client", match: "equals" },
      },
      { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
    ]
    const workflow = {
      workflowId: "wf_mtls",
      name: "mTLS",
      description: "",
      nodes,
      edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })),
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    }
    fs.writeFileSync(path.join(dir, "mtls.json"), JSON.stringify({ workflow }))
    const argv = ["run", "mtls.json", "--browser", channel!, "--insecure", "--var", `MTLS_URL=${url}`]
    try {
      const withCertificate = await run([...argv, "--client-cert", `127.0.0.1:${port}=${fixturePath("client.pem")},${fixturePath("client.key")}`])
      expect(withCertificate.stderr).toBe("")
      expect(withCertificate.stdout).toContain("✔ the client certificate is accepted")
      expect(withCertificate.code).toBe(EXIT_PASSED)

      const withoutCertificate = await run(argv)
      expect(withoutCertificate.code).toBe(EXIT_FAILED)
      expect(withoutCertificate.stdout).toMatch(/✖ open the page/)
    } finally {
      mtls.closeAllConnections()
      await new Promise<void>((resolve) => mtls.close(() => resolve()))
    }
  })
})

describe("apiweave run --bundle with browser steps", () => {
  const target = (): string => path.join(dir, "out", "results.awb")

  it("holds a picture of every step, and never the password a page shows", async (context) => {
    if (channel === undefined) return context.skip()
    heading = `Welcome ${PASSWORD}`
    const result = await run(["run", "web.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--bundle", target()])
    expect(result.stderr).toBe("")
    const { runs, films, evidence, blobs, text, manifest } = openBundle(target())
    const [only] = runs
    expect(only!.steps.map((step) => [step.nodeId, step.status, step.screenshot])).toEqual(
      ["b1", "b2", "b3", "b4", "b5"].map((nodeId) => [nodeId, nodeId === "b5" ? "failed" : "passed", "kept"]),
    )
    expect(only).toMatchObject({ failureKind: "check" })
    const steps = evidence.get(only!.runId)!
    for (const step of films[0]!.steps) {
      expect(step.screenshotId).toBe(steps[step.nodeId]!.browser!.screenshotArtifactId)
      // A JPEG begins with these bytes.
      expect(blobs.get(step.screenshotId!)!.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
    }
    expect(manifest.files.filter((file) => file.path.startsWith("blobs/")).map((file) => file.mediaType)).toEqual([...blobs].map(() => "image/jpeg"))
    expect(steps["b5"]!.browser).toMatchObject({ actual: "Welcome <SECRET>", ariaSnapshot: expect.stringContaining("Welcome <SECRET>") as string })
    for (const form of [PASSWORD, encodeURIComponent(PASSWORD), Buffer.from(PASSWORD).toString("base64")]) expect(text).not.toContain(form)
  }, BROWSER_TEST_TIMEOUT_MS)

  it("says that pictures were not asked for", async (context) => {
    if (channel === undefined) return context.skip()
    await run(["run", "web.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--bundle", target(), "--bundle-evidence", "failed"])
    const { runs, films, blobs } = openBundle(target())
    expect(runs[0]!.steps.map((step) => step.screenshot)).toEqual(Array(5).fill("not_asked"))
    expect(films[0]!.steps.map((step) => step.screenshotId)).toEqual(Array(5).fill(null))
    expect(blobs.size).toBe(0)
  }, BROWSER_TEST_TIMEOUT_MS)
})
