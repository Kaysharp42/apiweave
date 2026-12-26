import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import type { TLSSocket } from "node:tls"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type TestContext } from "vitest"
import { ArtifactFiles } from "../artifact_files"
import { BundleFiles } from "../bundle_files"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, runCli } from "../cli"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../runner/__tests__/browser_test_channel"
import { fixture, fixturePath, startConnectProxy } from "../../runner/__tests__/network_test_servers"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { openBundle } from "./bundle_reader"
import { FootageRecorder } from "../../runner/browser/footage"
import { launchChannel } from "../../runner/browser/launch_channel"
import { decodeFootage } from "@shared/browser/footage_file"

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
let onPage: (url: string | undefined) => void = () => undefined

function page(request: http.IncomingMessage, response: http.ServerResponse): void {
  onPage(request.url)
  if (request.url === "/hang") return
  if (request.url === "/login") {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Sign in</title>
<label for="email">Email</label><input id="email">
<label for="pw">Password</label><input id="pw" type="password">
<button onclick="location.href='/home'">Sign in</button>
<button onclick="document.querySelector('p').textContent='Ask your admin'">Help</button><p></p>`)
  } else if (request.url === "/started") {
    // Start data in a script, as many apps put into their pages.
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Started</title><body>
<script>const user = "qa@example.com"</script><style>/* qa@example.com */</style><p>Hello</p>
<button onclick="document.querySelector('p').textContent='Again'">Again</button>
<button onclick="document.querySelector('script').style.display='block'">Source</button>`)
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
  onPage = () => undefined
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

async function run(argv: readonly string[], stop?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(argv, {
    env: { APIWEAVE_SECRET_TEST_PASSWORD: PASSWORD },
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
    ...(stop === undefined ? {} : { stop }),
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

  it("prints a page's text so that no CI system obeys it", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (context) => {
    if (channel === undefined) context.skip()
    heading = "##vso[task.setvariable variable=PWNED]yes"

    const result = await run(["run", "web.json", "--browser", channel!, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=ada@example.com"])

    expect(result.stdout).toContain('Found: "# #vso[task.setvariable variable=PWNED]yes"')
  })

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
    expect(new Set(manifest.files.filter((file) => file.path.startsWith("blobs/")).map((file) => file.mediaType))).toEqual(new Set(["image/jpeg", "application/x-apiweave-footage"]))
    expect(steps["b5"]!.browser).toMatchObject({ actual: "Welcome <SECRET>", ariaSnapshot: expect.stringContaining("Welcome <SECRET>") as string })
    for (const form of [PASSWORD, encodeURIComponent(PASSWORD), Buffer.from(PASSWORD).toString("base64")]) expect(text).not.toContain(form)
  }, BROWSER_TEST_TIMEOUT_MS)

  const webRun = (channel: BrowserChannel, ...more: string[]): string[] => [
    "run", "web.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--bundle", target(), ...more,
  ]

  /** The largest difference of one colour channel of one pixel between two pictures. */
  async function difference(channel: BrowserChannel, ...pictures: readonly Buffer[]): Promise<number> {
    const browser = await launchChannel(channel, { headless: true })
    try {
      return await (await browser.newPage()).evaluate(async (sources) => {
        const [one, other] = await Promise.all(
          sources.map(async (source) => {
            const image = new Image()
            image.src = source
            await image.decode()
            const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!
            context.drawImage(image, 0, 0)
            return context.getImageData(0, 0, image.width, image.height).data
          }),
        )
        return one!.reduce((most, value, index) => Math.max(most, Math.abs(value - other![index]!)), 0)
      }, pictures.map((jpeg) => `data:image/jpeg;base64,${jpeg.toString("base64")}`))
    } finally {
      await browser.close()
    }
  }

  /** Where the temporary folders of the command go, so that what it leaves behind can be listed. */
  function temporaryFolders(context: TestContext): () => string[] {
    const temporary = path.join(dir, "tmp")
    fs.mkdirSync(temporary)
    for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temporary)
    context.onTestFinished(() => void vi.unstubAllEnvs())
    return () => fs.readdirSync(temporary).filter((name) => name.startsWith("apiweave-"))
  }

  it("holds footage of clicks and typing, in a called workflow and every data row, but none of a step with a secret", async (context) => {
    if (channel === undefined) return context.skip()
    const left = temporaryFolders(context)
    const node = (nodeId: string, type: string, config: object): object => ({ nodeId, type, label: nodeId, position: { x: 0, y: 0 }, config })
    const workflow = (workflowId: string, steps: object[]): object => {
      const nodes = [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, ...steps] as { nodeId: string }[]
      const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
      return { workflowId, name: workflowId, description: "", nodes, edges, variables: {}, tags: [], selectedEnvironmentId: null }
    }
    const main = workflow("wf_main", [
      node("open", "browser", { action: "navigate", url: "{{env.BASE_URL}}/login" }),
      node("email", "browser", { action: "fill", locator: { kind: "label", value: "Email" }, value: "{{env.TEST_EMAIL}}" }),
      node("call", "workflow", { targetWorkflowId: "wf_help" }),
      node("password", "browser", { action: "fill", locator: { kind: "label", value: "Password" }, value: "{{secrets.TEST_PASSWORD}}" }),
      node("enter", "browser", { action: "click", locator: { kind: "role", role: "button", name: "Sign in" } }),
    ])
    const help = workflow("wf_help", [node("help", "browser", { action: "click", locator: { kind: "role", role: "button", name: "Help" } })])
    const project = {
      schemaVersion: "2.0",
      type: "aweproject",
      project: { projectId: "prj_video", name: "Video", description: "", color: "#6366f1", workflowOrder: [] },
      workflows: [main, help],
      environments: [],
      secretReferences: [{ name: "TEST_PASSWORD", scopeType: "workspace", scopeId: "ws_fixture" }],
      metadata: { exportedAt: "2026-10-07T00:00:00.000Z", schemaVersion: "2.0", workflowCount: 2, environmentCount: 0, secretReferenceCount: 1 },
    }
    fs.writeFileSync(path.join(dir, "video.aweproject"), JSON.stringify(project))

    const result = await run([
      "run", "video.aweproject", "--workflow", "wf_main", "-n", "2", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--bundle", target(),
    ])
    expect(result.stderr).toBe("")
    expect(result.code).toBe(EXIT_PASSED)
    const { runs, films, evidence, blobs, manifest } = openBundle(target())
    const footage = runs.map((one) => Object.fromEntries(one.steps.filter((step) => step.type === "browser").map((step) => [step.nodeId, step.footage])))
    const top = { open: expect.stringMatching(/^(kept|nothing_moved)$/) as string, email: "kept", password: "secret_on_page", enter: "secret_on_page" }
    // The oldest first: each row, then the workflow it called.
    expect(footage).toEqual([top, { help: "kept" }, top, { help: "kept" }])

    // The film of each row shows the clicks and typing, those of the called workflow too.
    expect(films).toHaveLength(2)
    for (const film of films) {
      // A film step's id ends with its node, also for a step of a called workflow.
      const stepOf = (nodeId: string): (typeof film.steps)[number] => film.steps.find((candidate) => candidate.id.endsWith(`:${nodeId}`))!
      for (const nodeId of ["email", "help"]) {
        const step = stepOf(nodeId)
        const { frames, points } = decodeFootage(blobs.get(step.footageId!)!)
        expect(frames.length).toBeGreaterThan(0)
        expect(points).toHaveLength(1)
        expect(manifest.files.find((file) => file.path === `blobs/${step.footageId!}`)!.mediaType).toBe("application/x-apiweave-footage")
      }
      expect(stepOf("password").footageId).toBeNull()
    }
    expect(evidence.get(runs[1]!.runId)!["help"]!.browser!.footageArtifactId).toBe(films[0]!.steps.find((step) => step.id.endsWith(":help"))!.footageId)
    expect(left()).toEqual([])
  }, BROWSER_TEST_TIMEOUT_MS)

  it("keeps no footage of a page that shows a secret the workflow never looks up", async (context) => {
    if (channel === undefined) return context.skip()
    // The email is typed as a literal, and the CLI was given the same value as a secret.
    // The second one is a word of the reason, which is masked in the stored step like any text.
    const result = await run([...webRun(channel), "--secret", "OTHER=qa@example.com", "--secret", "WORD=page"])
    expect(result.code).toBe(EXIT_PASSED)
    expect(openBundle(target()).runs[0]!.steps.find((step) => step.nodeId === "b2")!.footage).toBe("secret_on_page")
  }, BROWSER_TEST_TIMEOUT_MS)

  it("reads the text of a script only when the page shows it", async (context) => {
    if (channel === undefined) return context.skip()
    const click = (name: string): object => ({ action: "click", locator: { kind: "role", role: "button", name } })
    const steps = [{ action: "navigate", url: "{{env.BASE_URL}}/started" }, click("Again"), click("Source")]
    const nodes = [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      ...steps.map((config, index) => ({ nodeId: `s${index + 1}`, type: "browser", label: `s${index + 1}`, position: { x: 0, y: 0 }, config })),
      { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
    ]
    const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
    fs.writeFileSync(path.join(dir, "started.json"), JSON.stringify({ workflow: { workflowId: "wf_started", name: "Started", nodes, edges, variables: {}, tags: [] } }))

    const result = await run(["run", "started.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--secret", "OTHER=qa@example.com", "--bundle", target()])

    expect(result.code, result.stdout + result.stderr).toBe(EXIT_PASSED)
    expect(openBundle(target()).runs[0]!.steps.map((step) => step.footage).slice(1)).toEqual(["kept", "secret_on_page"])
  }, BROWSER_TEST_TIMEOUT_MS)

  it.for(["all", "none"] as const)("paints a secret the workflow never looks up over in screenshots, with --bundle-evidence %s", { timeout: BROWSER_TEST_TIMEOUT_MS }, async (level, context) => {
    if (channel === undefined) return context.skip()
    // Painted over, the field looks the same whatever was typed into it.
    const typed = async (email: string): Promise<Buffer> => {
      const evidence = path.join(dir, `evidence-${email}`)
      await run([...webRun(channel!), "--var", `TEST_EMAIL=${email}`, "--secret", `OTHER=${email}`, "--bundle-evidence", level, "--evidence-dir", evidence])
      return fs.readFileSync(path.join(evidence, fs.readdirSync(evidence)[0]!, "b2.jpg"))
    }
    // Not byte for byte: two pictures of the same page differ by a little JPEG noise.
    expect(await difference(channel, await typed("qa@example.com"), await typed("zz@other.test"))).toBeLessThan(60)
  })

  /** Every write into the run's folder that `full` picks fails as on a full disk. */
  function fillDisk(context: TestContext, full: (body: Buffer) => boolean): void {
    const write = fs.writeFileSync
    const spy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, body, options) => {
      if (String(file).includes("apiweave-run-") && full(body as Buffer)) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })
      write(file, body, options)
    })
    context.onTestFinished(() => spy.mockRestore())
  }
  const isScreenshot = (body: Buffer): boolean => body[0] === 0xff

  it.for(["footage is stored", "a screenshot is stored", "the bundle is packed"] as const)("gives up the footage, not the bundle, when the disk is full as %s", async (when, context) => {
    if (channel === undefined) return context.skip()
    if (when === "footage is stored") fillDisk(context, (body) => !isScreenshot(body))
    if (when === "a screenshot is stored") {
      // Once, and only when there is footage to give up.
      let footage = false
      let failed = false
      fillDisk(context, (body) => {
        if (!isScreenshot(body)) footage = true
        else if (footage && !failed) return (failed = true)
        return false
      })
    }
    if (when === "the bundle is packed") {
      const pack = vi.spyOn(BundleFiles.prototype, "write").mockRejectedValueOnce(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }))
      context.onTestFinished(() => pack.mockRestore())
    }

    const result = await run(webRun(channel))

    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stderr).toBe("apiweave: the disk is full, so the run bundle holds no footage\n")
    const { runs, manifest } = openBundle(target())
    expect(runs[0]!.steps.map((step) => step.screenshot)).toEqual(Array(5).fill("kept"))
    expect(runs[0]!.steps.find((step) => step.nodeId === "b2")!.footage).toBe("not_possible")
    expect(manifest.files.map((file) => file.mediaType)).not.toContain("application/x-apiweave-footage")
  }, BROWSER_TEST_TIMEOUT_MS)

  it("keeps the footage of a run within 50 MB, and says which steps got none for it", async (context) => {
    if (channel === undefined) return context.skip()
    const end = vi.spyOn(FootageRecorder.prototype, "end").mockImplementation(async () => new Uint8Array(20 * 1024 * 1024))
    context.onTestFinished(() => end.mockRestore())
    await run(webRun(channel, "-n", "2"))
    const { runs, blobs } = openBundle(target())
    for (const one of runs) expect(one.steps.map((step) => step.footage)).toEqual(["kept", "kept", "limit", "limit", "limit"])
    expect([...blobs.values()].filter((blob) => blob.length === 20 * 1024 * 1024)).toHaveLength(1)
  }, BROWSER_TEST_TIMEOUT_MS)

  it("says that footage was not possible when the browser cannot be recorded", async (context) => {
    if (channel === undefined) return context.skip()
    const record = vi.spyOn(FootageRecorder, "start").mockRejectedValue(new Error("no screencast"))
    context.onTestFinished(() => record.mockRestore())
    expect((await run(webRun(channel))).code).toBe(EXIT_PASSED)
    expect(openBundle(target()).runs[0]!.steps.map((step) => step.footage)).toEqual(Array(5).fill("not_possible"))
  }, BROWSER_TEST_TIMEOUT_MS)

  it("records nothing without --bundle, or when no evidence was asked for", async (context) => {
    if (channel === undefined) return context.skip()
    const record = vi.spyOn(FootageRecorder, "start")
    context.onTestFinished(() => record.mockRestore())
    await run(["run", "web.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--evidence-dir", "evidence"])
    await run(webRun(channel, "--bundle-evidence", "none"))
    expect(record).not.toHaveBeenCalled()
    const { runs, blobs } = openBundle(target())
    expect(runs[0]!.steps.map((step) => step.footage)).toEqual(Array(5).fill("not_asked"))
    expect(blobs.size).toBe(0)
  }, BROWSER_TEST_TIMEOUT_MS)

  it("leaves no temporary files when it is stopped, and keeps the footage taken until then", async (context) => {
    if (channel === undefined) return context.skip()
    const left = temporaryFolders(context)
    const stop = new AbortController()
    onPage = (url) => {
      if (url === "/home") stop.abort()
    }
    expect((await run(webRun(channel), stop.signal)).code).toBe(EXIT_FAILED)
    const { manifest, runs } = openBundle(target())
    expect(manifest.outcome.status).toBe("cancelled")
    expect(runs[0]!.steps.find((step) => step.nodeId === "b2")!.footage).toBe("kept")
    expect(left()).toEqual([])
  }, BROWSER_TEST_TIMEOUT_MS)

  it("says that pictures were not asked for", async (context) => {
    if (channel === undefined) return context.skip()
    await run(["run", "web.json", "--browser", channel, "--var", `BASE_URL=${baseUrl}`, "--var", "TEST_EMAIL=qa@example.com", "--bundle", target(), "--bundle-evidence", "failed"])
    const { runs, films, blobs } = openBundle(target())
    expect(runs[0]!.steps.map((step) => step.screenshot)).toEqual(Array(5).fill("not_asked"))
    expect(films[0]!.steps.map((step) => step.screenshotId)).toEqual(Array(5).fill(null))
    // The run passed, so what was recorded of it stays out.
    expect(runs[0]!.steps.map((step) => step.footage)).toEqual(Array(5).fill("not_asked"))
    expect(films[0]!.steps.map((step) => step.footageId)).toEqual(Array(5).fill(null))
    expect(blobs.size).toBe(0)
  }, BROWSER_TEST_TIMEOUT_MS)
})
