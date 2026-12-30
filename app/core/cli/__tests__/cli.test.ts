import { createHmac } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { version } from "../../../package.json"
import { EXIT_FAILED, EXIT_PASSED, EXIT_USAGE, USAGE, runCli } from "../cli"
import { startFakeOAuthServer } from "../../runner/__tests__/oauth_fake_server"
import { startGrpcServer, TEST_PROTO_FILES } from "../../runner/__tests__/grpc_test_server"
import {
  AWS_ACCESS_KEY_ID,
  AWS_SECRET,
  DIGEST_PASSWORD,
  DIGEST_USER,
  digestServer,
  startServer as startAuthServer,
  verifyAwsSignature,
} from "../../runner/__tests__/auth_test_servers"
import {
  PFX_PASSPHRASE,
  fixturePath,
  startConnectProxy,
  startHttpsServer,
  type TestProxy,
  type TestServer,
} from "../../runner/__tests__/network_test_servers"

const FIXTURE = path.join(__dirname, "..", "__fixtures__", "smoke.aweproject")
const REPOSITORY = path.join(__dirname, "..", "__fixtures__", "workspace-repo")
const TOKEN = "s3cr3t-fixture-token"

let server: http.Server
let baseUrl: string
let received: string[]
/** `<path> <x-user header>` of every request, for data-driven runs. */
let requests: string[]
/** Told of each request to `/hang`, which is never answered. */
let onHang: () => void
let dir: string

beforeAll(async () => {
  server = http.createServer((request, response) => {
    received.push(request.headers.authorization ?? "")
    requests.push(`${request.url} ${request.headers["x-user"] ?? ""}`)
    if (request.url === "/hang/health.json") {
      onHang()
    } else if (request.url === "/slow/health.json") {
      setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" })), 1000)
    } else if (request.url === "/health.json") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }))
    } else {
      // Echo the credential back, so a leak through the response would show.
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "down", auth: request.headers.authorization }))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
  received = []
  requests = []
  onHang = () => undefined
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-"))
})

async function run(argv: readonly string[], env: Record<string, string> = {}, stop?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(argv, {
    env,
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
    ...(stop === undefined ? {} : { stop }),
  })
  return { code, stdout, stderr }
}

/** A run stopped when a request to `/hang` arrives. */
function runUntilHang(argv: readonly string[]): ReturnType<typeof run> {
  const stop = new AbortController()
  onHang = () => stop.abort()
  return run(argv, { APIWEAVE_SECRET_API_TOKEN: TOKEN }, stop.signal)
}

const STOPPED = "apiweave: stopped early; the reports hold what ran until then\n"

describe("apiweave run, stopped early", () => {
  it("reports the finished workflow, the cancelled one and the ones never started", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as {
      project: { workflowOrder: unknown[] }
      workflows: { workflowId: string; name: string }[]
    }
    const health = JSON.stringify(project.workflows[0])
    project.workflows = ["First", "Second", "Third"].map((name) => ({
      ...(JSON.parse(name === "Second" ? health.replace("{{env.baseUrl}}", "{{env.baseUrl}}/hang") : health) as { workflowId: string }),
      workflowId: `wf_${name}`,
      name,
    }))
    project.project.workflowOrder = project.workflows.map(({ workflowId }, order) => ({ workflowId, order, enabled: true, continueOnFail: true }))
    fs.writeFileSync(path.join(dir, "three.aweproject"), JSON.stringify(project))

    const result = await runUntilHang(["run", "three.aweproject", "--var", `baseUrl=${baseUrl}`, "-r", "junit,html"])

    expect(result).toMatchObject({ code: EXIT_FAILED, stderr: STOPPED })
    const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
    const [first, second, third] = junit.split("<testsuite ").slice(1)
    expect(first).toContain("name=\"First\"")
    expect(first).toContain("failures=\"0\"")
    expect(second).toContain("name=\"Second\"")
    expect(second).toContain("cancelled")
    expect(second).toContain("failures=\"1\"")
    expect(third).toContain("name=\"Third\"")
    expect(third).toContain("<skipped message=\"Not run: the project run stopped before this workflow\"/>")
    expect(received).toHaveLength(2)
  })

  it("starts no further iteration, and no further load run", async () => {
    const argv = ["run", FIXTURE, "--workflow", "Health check", "--var", `baseUrl=${baseUrl}/hang`]

    expect(await runUntilHang([...argv, "-n", "5"])).toMatchObject({ code: EXIT_FAILED, stderr: STOPPED })
    expect(received).toHaveLength(1)

    received = []
    expect(await runUntilHang([...argv, "-n", "50", "-c", "1"])).toMatchObject({ code: EXIT_FAILED, stderr: STOPPED })
    expect(received).toHaveLength(1)
  })

  it("sends nothing when it is stopped before the run starts", async () => {
    const result = await run(["run", FIXTURE, "--var", `baseUrl=${baseUrl}`], { APIWEAVE_SECRET_API_TOKEN: TOKEN }, AbortSignal.abort())
    expect(result).toMatchObject({ code: EXIT_FAILED, stderr: STOPPED })
    expect(received).toEqual([])
  })
})

describe("apiweave run", () => {
  it("passes a project bundle with the secret from the environment and exits 0", async () => {
    const result = await run(
      ["run", FIXTURE, "--env", "CI", "--var", `baseUrl=${baseUrl}`, "-r", "cli,junit"],
      { APIWEAVE_SECRET_API_TOKEN: TOKEN },
    )

    expect(result.stderr).toBe("")
    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toEqual([`Bearer ${TOKEN}`])
    expect(result.stdout).toContain("✔ GET /health.json")
    expect(result.stdout).toContain("✔ Status is ok")
    expect(result.stdout).not.toContain("\u001b[")
    const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
    expect(junit).toContain('tests="2" failures="0"')
  })

  it("runs each workflow against the environment it was saved with when --env is not given", async () => {
    const result = await run(["run", FIXTURE, "--var", `baseUrl=${baseUrl}`], { APIWEAVE_SECRET_API_TOKEN: TOKEN })

    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toEqual([`Bearer ${TOKEN}`])
  })

  it("fails on a failed assertion with exit 1 and a JUnit failure, never printing the secret", async () => {
    const junitPath = path.join(dir, "out", "junit.xml")
    const htmlPath = path.join(dir, "out", "report.html")
    const result = await run([
      "run", FIXTURE, "--env", "CI", "--var", `baseUrl=${baseUrl}/down`, "--secret", `API_TOKEN=${TOKEN}`,
      "--reporter-junit-export", junitPath, "--reporter-html-export", htmlPath,
    ])

    expect(result.code).toBe(EXIT_FAILED)
    expect(received).toEqual([`Bearer ${TOKEN}`])
    expect(result.stdout).toContain("✖ Status is ok")
    expect(result.stdout).toContain("1 of 1 assertion rules failed")
    const junit = fs.readFileSync(junitPath, "utf8")
    expect(junit).toContain('failures="1"')
    expect(junit).toContain('<failure message="1 of 1 assertion rules failed" type="AssertionError">')
    const html = fs.readFileSync(htmlPath, "utf8")
    // No browser step ran, so the footer names no browser after the operating system.
    expect(html).toContain(`Node.js ${process.versions.node} · ${os.type()} ${os.release()} ${os.arch()}</footer>`)
    for (const output of [result.stdout, result.stderr, junit, html]) {
      expect(output).not.toContain(TOKEN)
    }
  })

  it("runs a single workflow export, its environment and a dotenv secrets file", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: unknown[]; environments: unknown[] }
    const exportFile = path.join(dir, "health.json")
    fs.writeFileSync(exportFile, JSON.stringify({ workflow: project.workflows[0], environments: project.environments }))
    fs.writeFileSync(path.join(dir, "secrets.env"), `API_TOKEN=${TOKEN}\n`)
    fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify({ baseUrl }))

    const result = await run(["run", "health.json", "--env-file", "env.json", "--secrets-file", "secrets.env"])

    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toEqual([`Bearer ${TOKEN}`])

    const picked = await run(["run", "health.json", "--workflow", "Health", "--secrets-file", "secrets.env"])
    expect(picked.code).toBe(EXIT_USAGE)
    expect(picked.stderr).toContain("--workflow picks a workflow in a project bundle; this file is a single workflow")
  })

  it("says in the HTML report which commit, branch and CI job it belongs to, and nothing outside CI", async () => {
    const html = path.join(dir, "report.html")
    const argv = ["run", FIXTURE, "--var", `baseUrl=${baseUrl}`, "-r", "html", "--reporter-html-export", html]
    const secrets = { APIWEAVE_SECRET_API_TOKEN: TOKEN }
    const commit = "0123456789abcdef0123456789abcdef01234567"

    const ci = await run([...argv, "--shard", "2/4"], {
      ...secrets, JENKINS_URL: "https://ci.example.com/", BUILD_URL: "https://ci.example.com/job/3/", GIT_COMMIT: commit, GIT_BRANCH: `origin/<b>${TOKEN}`, APIWEAVE_TESTS_COMMIT: commit,
    })
    expect(ci).toMatchObject({ code: EXIT_PASSED, stderr: "" })
    // A branch name is someone else's text: escaped, and masked like the rest of the report.
    expect(fs.readFileSync(html, "utf8")).toContain(
      `<p class="meta">branch &lt;b&gt;&lt;SECRET&gt; · commit <span title="${commit}">0123456789</span> · shard 2/4 · <a href="https://ci.example.com/job/3/">CI job</a></p>`,
    )

    await run(argv, secrets)
    expect(fs.readFileSync(html, "utf8").match(/<h1>[\s\S]*?<div class="totals">/)?.[0].match(/<p /g)).toHaveLength(1)
  })

  it.each([
    [["--shard", "5/4"], {}, "--shard must be <i>/<n>"],
    [["--shard", "half"], {}, "--shard must be <i>/<n>"],
    [[], { APIWEAVE_BUILD_DIGEST: "shop:latest" }, "APIWEAVE_BUILD_DIGEST must be sha256:"],
  ])("refuses %j %j before anything is sent", async (flags, env, message) => {
    const result = await run(["run", FIXTURE, "--var", `baseUrl=${baseUrl}`, ...flags], { APIWEAVE_SECRET_API_TOKEN: TOKEN, ...env })
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain(message)
    expect(received).toEqual([])
  })

  it("prints the version of package.json with --version and exits 0", async () => {
    const result = await run(["--version"])
    expect(result).toMatchObject({ code: EXIT_PASSED, stdout: `${version}\n`, stderr: "" })
  })

  it("prints the usage with --help and exits 0", async () => {
    const result = await run(["run", FIXTURE, "-h"])

    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stdout).toBe(USAGE)
    expect(result.stderr).toBe("")
  })

  it("exits 2 on a JSON file that is not something it can run", async () => {
    fs.writeFileSync(path.join(dir, "other.json"), JSON.stringify({ hello: "world" }))

    const result = await run(["run", "other.json"])

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("is not an APIWeave workspace repository, workflow export, .aweproject project bundle or Postman collection")
  })

  it("honours --contract against a node's responseSchemas", async () => {
    const workflow = {
      workflowId: "wf_contract",
      name: "Contract",
      description: "",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "req", type: "http-request", label: "GET /other.json", position: { x: 240, y: 0 },
          config: {
            method: "GET",
            url: `${baseUrl}/other.json`,
            responseSchemas: { "200": { type: "object", required: ["status"], properties: { status: { type: "integer" } } } },
          },
        },
        { nodeId: "end", type: "end", position: { x: 480, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "req" },
        { edgeId: "e2", source: "req", target: "end" },
      ],
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    }
    fs.writeFileSync(path.join(dir, "contract.json"), JSON.stringify({ workflow }))

    // No OpenAPI metadata: the contract check is off by default.
    expect((await run(["run", "contract.json"])).code).toBe(EXIT_PASSED)

    // --contract fail forces the check, and the body does not match.
    const junitPath = path.join(dir, "contract-junit.xml")
    const htmlPath = path.join(dir, "contract-report.html")
    const failed = await run(
      ["run", "contract.json", "--contract", "fail", "--reporter-junit-export", junitPath, "--reporter-html-export", htmlPath],
    )
    expect(failed.code).toBe(EXIT_FAILED)
    expect(failed.stdout).toContain("Response does not match the schema for status 200")
    expect(fs.readFileSync(junitPath, "utf8")).toContain('Expected "integer"')

    // --contract warn records it without failing the run.
    const warned = await run(
      ["run", "contract.json", "--contract", "warn", "--reporter-junit-export", junitPath, "--reporter-html-export", htmlPath],
    )
    expect(warned.code).toBe(EXIT_PASSED)
    expect(fs.readFileSync(htmlPath, "utf8")).toContain("Expected &quot;integer&quot;")
    expect(fs.readFileSync(junitPath, "utf8")).toContain("Contract warning")
    expect(warned.stdout).toContain("Contract warning")

    // An unknown mode is a usage error.
    const bad = await run(["run", "contract.json", "--contract", "bogus"])
    expect(bad.code).toBe(EXIT_USAGE)
    expect(bad.stderr).toContain("--contract must be one of off, warn or fail")
  })

  it("masks a secret in a node label before escaping, so the JUnit and HTML stay well-formed", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { nodes: { nodeId: string; label?: string }[] }[]; environments: unknown[] }
    const workflow = project.workflows[0]!
    workflow.nodes = workflow.nodes.map((node) => (node.nodeId === "get-health" ? { ...node, label: "Login as admin" } : node))
    fs.writeFileSync(path.join(dir, "login.json"), JSON.stringify({ workflow, environments: project.environments }))
    const junitPath = path.join(dir, "junit.xml")
    const htmlPath = path.join(dir, "report.html")

    const result = await run(
      ["run", "login.json", "--env", "CI", "--var", `baseUrl=${baseUrl}`, "--reporter-junit-export", junitPath, "--reporter-html-export", htmlPath],
      { APIWEAVE_SECRET_API_TOKEN: TOKEN, APIWEAVE_SECRET_ADMIN_PASSWORD: "admin" },
    )

    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stdout).toContain("Login as <SECRET>")
    const junit = fs.readFileSync(junitPath, "utf8")
    expect(junit).toContain('name="Login as &lt;SECRET&gt;"')
    const html = fs.readFileSync(htmlPath, "utf8")
    expect(html).toContain("Login as &lt;SECRET&gt;")
    for (const output of [junit, html]) expect(output).not.toContain("<SECRET>")
  })

  describe("OAuth 2.0", () => {
    /** The fixture's workflow, its request authenticated with `oauth2` against `url`. */
    function oauthWorkflow(url: string, oauth2: Record<string, unknown>): string {
      const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { nodes: { nodeId: string; config?: object }[] }[] }
      const workflow = project.workflows[0]!
      workflow.nodes = workflow.nodes
        .filter((node) => node.nodeId !== "check-status")
        .map((node) => (node.nodeId === "get-health" ? { ...node, config: { url: `${url}/api`, auth: { type: "oauth2", oauth2 } } } : node))
      fs.writeFileSync(path.join(dir, "oauth.json"), JSON.stringify({ workflow }))
      return "oauth.json"
    }

    it("runs a client-credentials workflow, fetching one token for every iteration and never printing it", async () => {
      const idp = await startFakeOAuthServer()
      try {
        const file = oauthWorkflow(idp.url, {
          grantType: "client_credentials",
          tokenUrl: `${idp.url}/token`,
          clientId: "ci",
          clientSecret: "{{secrets.CLIENT_SECRET}}",
          clientAuth: "body",
        })
        const result = await run(["run", file, "-n", "2", "-r", "cli,junit"], { APIWEAVE_SECRET_CLIENT_SECRET: "ci-secret-value" })

        expect(result.stderr).toBe("")
        expect(result.code).toBe(EXIT_PASSED)
        expect(idp.tokenCalls).toHaveLength(1)
        expect(idp.tokenCalls[0]!.form.get("client_secret")).toBe("ci-secret-value")
        expect(idp.apiCalls).toEqual(["Bearer tok-1-abcdef", "Bearer tok-1-abcdef"])
        const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
        for (const output of [result.stdout, junit]) {
          expect(output).not.toContain("tok-1-abcdef")
          expect(output).not.toContain("ci-secret-value")
        }
      } finally {
        await idp.close()
      }
    })

    it("uses a refresh token given as the token secret for an authorization-code workflow", async () => {
      const idp = await startFakeOAuthServer()
      try {
        const file = oauthWorkflow(idp.url, {
          grantType: "authorization_code",
          authorizationUrl: `${idp.url}/authorize`,
          tokenUrl: `${idp.url}/token`,
          clientId: "ci",
          tokenSecret: "{{secrets.API_OAUTH}}",
        })
        const result = await run(["run", file], { APIWEAVE_SECRET_API_OAUTH: "ci-refresh-token" })

        expect(result.code).toBe(EXIT_PASSED)
        expect(Object.fromEntries(idp.tokenCalls[0]!.form)).toEqual({ grant_type: "refresh_token", refresh_token: "ci-refresh-token", client_id: "ci" })
        expect(idp.apiCalls).toEqual(["Bearer tok-1-abcdef"])
      } finally {
        await idp.close()
      }
    })
  })

  describe("signed auth", () => {
    /** The fixture's workflow, its one request sent to `url` with `auth`. */
    function authWorkflow(url: string, auth: Record<string, unknown>): string {
      const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { nodes: { nodeId: string; config?: object }[] }[] }
      const workflow = project.workflows[0]!
      workflow.nodes = workflow.nodes
        .filter((node) => node.nodeId !== "check-status")
        .map((node) => (node.nodeId === "get-health" ? { ...node, config: { url, auth } } : node))
      fs.writeFileSync(path.join(dir, "auth.json"), JSON.stringify({ workflow }))
      return "auth.json"
    }

    it("signs with AWS Signature V4 from secrets in the environment", async () => {
      const api = await startAuthServer(verifyAwsSignature)
      try {
        const file = authWorkflow(`${api.base}/items`, {
          type: "awsSigV4",
          awsSigV4: { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: "{{secrets.AWS_SECRET}}", region: "eu-west-1", service: "execute-api" },
        })
        const result = await run(["run", file], { APIWEAVE_SECRET_AWS_SECRET: AWS_SECRET })

        expect(result.stderr).toBe("")
        expect(result.code).toBe(EXIT_PASSED)
        expect(api.received).toHaveLength(1)
        expect(result.stdout).not.toContain(AWS_SECRET)
      } finally {
        await api.close()
      }
    })

    it("answers a Digest challenge with the password from the environment", async () => {
      const api = await startAuthServer(digestServer("SHA-256"))
      try {
        const file = authWorkflow(`${api.base}/digest`, { type: "digest", digest: { username: DIGEST_USER, password: "{{secrets.DIGEST_PASSWORD}}" } })
        const result = await run(["run", file], { APIWEAVE_SECRET_DIGEST_PASSWORD: DIGEST_PASSWORD })

        expect(result.code).toBe(EXIT_PASSED)
        expect(api.received).toHaveLength(2)
      } finally {
        await api.close()
      }
    })

    it("signs a JWT with the key from the environment and masks it in reports", async () => {
      const api = await startAuthServer((request, response) => {
        const [header, payload, signature] = String(request.headers["authorization"]).slice("Bearer ".length).split(".")
        const ok = createHmac("sha256", "ci-jwt-key").update(`${header}.${payload}`).digest("base64url") === signature
        // Echo the token, so a leak through the response would show.
        response.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify({ token: request.headers.authorization }))
      })
      try {
        const file = authWorkflow(`${api.base}/me`, { type: "jwt", jwt: { algorithm: "HS256", secret: "{{secrets.JWT_KEY}}", payload: '{"sub": "ci"}' } })
        const result = await run(["run", file, "-r", "cli,junit"], { APIWEAVE_SECRET_JWT_KEY: "ci-jwt-key" })

        expect(result.code).toBe(EXIT_PASSED)
        const token = String(api.received[0]!.headers["authorization"]).slice("Bearer ".length)
        const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
        for (const output of [result.stdout, junit]) expect(output).not.toContain(token)
      } finally {
        await api.close()
      }
    })
  })

  it.each([
    [[], 2],
    [["--bail"], 1],
  ])("runs the next workflow after a failure unless --bail: %j", async (flags, requests) => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { workflowId: string; name: string }[] }
    project.workflows.push({ ...project.workflows[0]!, workflowId: "wf_second", name: "Second" })
    fs.writeFileSync(path.join(dir, "two.aweproject"), JSON.stringify(project))

    const result = await run(["run", "two.aweproject", "--var", `baseUrl=${baseUrl}/down`, ...flags], { APIWEAVE_SECRET_API_TOKEN: TOKEN })

    expect(result.code).toBe(EXIT_FAILED)
    expect(received).toHaveLength(requests)
  })

  it("runs a Call Workflow node against the imported copy of its target", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: object[] }
    project.workflows.push({
      workflowId: "wf_caller",
      name: "Caller",
      description: "",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type: "workflow", label: "Call health", position: { x: 240, y: 0 }, config: { targetWorkflowId: "wf_health" } },
        { nodeId: "end", type: "end", position: { x: 480, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "call" },
        { edgeId: "e2", source: "call", target: "end" },
      ],
      variables: {},
      tags: [],
      selectedEnvironmentId: "env_ci",
    })
    fs.writeFileSync(path.join(dir, "calls.aweproject"), JSON.stringify(project))

    const result = await run(
      ["run", "calls.aweproject", "--workflow", "Caller", "--var", `baseUrl=${baseUrl}`],
      { APIWEAVE_SECRET_API_TOKEN: TOKEN },
    )

    expect(result.stderr).toBe("")
    expect(result.code).toBe(EXIT_PASSED)
    expect(received).toEqual([`Bearer ${TOKEN}`])
  })

  it("exits 2 for a value a called workflow reads, before anything is sent", async () => {
    type WorkflowJson = { workflowId: string; nodes: { nodeId: string; config?: { url?: string } }[]; [field: string]: unknown }
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: WorkflowJson[] }
    project.workflows.find((workflow) => workflow.workflowId === "wf_health")!.nodes.find((node) => node.nodeId === "get-health")!.config!.url =
      "{{env.CALLED_BASE}}/health.json"
    project.workflows.push({
      workflowId: "wf_caller",
      name: "Caller",
      description: "",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type: "workflow", label: "Call health", position: { x: 240, y: 0 }, config: { targetWorkflowId: "wf_health" } },
        { nodeId: "end", type: "end", position: { x: 480, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "call" },
        { edgeId: "e2", source: "call", target: "end" },
      ],
      variables: {},
      tags: [],
      selectedEnvironmentId: "env_ci",
    })
    fs.writeFileSync(path.join(dir, "calls-env.aweproject"), JSON.stringify(project))

    const result = await run(
      ["run", "calls-env.aweproject", "--workflow", "Caller", "--var", `baseUrl=${baseUrl}`],
      { APIWEAVE_SECRET_API_TOKEN: TOKEN },
    )

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("environment variables {{env.CALLED_BASE}} are not set")
    expect(received).toEqual([])
  })

  it("runs http-request scripts: a secret they read is required and masked, and their tests and output reach the reports", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { nodes: { nodeId: string; config?: object }[] }[] }
    const workflow = project.workflows[0]!
    workflow.nodes = workflow.nodes
      .filter((node) => node.nodeId !== "check-status")
      .map((node) =>
        node.nodeId === "get-health"
          ? {
              ...node,
              config: {
                url: `${baseUrl}/down`,
                scripts: {
                  preRequest: 'aw.request.headers.Authorization = "Bearer " + aw.secrets.get("SCRIPT_TOKEN")',
                  postResponse: 'console.log("auth echoed:", aw.response.json().auth)\naw.test("service is up", () => aw.expect(aw.response.json().status).toBe("ok"))',
                },
              },
            }
          : node,
      )
    fs.writeFileSync(path.join(dir, "scripted.json"), JSON.stringify({ workflow }))

    const missing = await run(["run", "scripted.json"])
    expect(missing.code).toBe(EXIT_USAGE)
    expect(missing.stderr).toContain("SCRIPT_TOKEN")
    expect(received).toEqual([])

    const junitPath = path.join(dir, "junit.xml")
    const result = await run(["run", "scripted.json", "--reporter-junit-export", junitPath], { APIWEAVE_SECRET_SCRIPT_TOKEN: TOKEN })
    expect(result.code).toBe(EXIT_FAILED)
    expect(received).toEqual([`Bearer ${TOKEN}`])
    expect(result.stdout).toContain("Post-response script: 1 of 1 tests failed")
    expect(result.stdout).toContain('Test "service is up": failed — AssertionError: expected "down" to be "ok"')
    expect(result.stdout).toContain("> auth echoed: Bearer <SECRET>")
    const junit = fs.readFileSync(junitPath, "utf8")
    expect(junit).toContain("<system-out>auth echoed: Bearer &lt;SECRET&gt;</system-out>")
    for (const output of [result.stdout, result.stderr, junit]) expect(output).not.toContain(TOKEN)
  })

  it("fails a response that breaks its schema with exit 1, listing each violation in the console and JUnit", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: { nodes: { nodeId: string; config?: object }[] }[] }
    const workflow = project.workflows[0]!
    workflow.nodes = workflow.nodes
      .filter((node) => node.nodeId !== "check-status")
      .map((node) =>
        node.nodeId === "get-health"
          ? {
              ...node,
              config: {
                url: `${baseUrl}/health.json`,
                openapiMeta: { source: "openapi", method: "GET", path: "/health.json", operationId: null, fingerprint: "|GET|/health.json|" },
                responseSchemas: {
                  "200": { type: "object", required: ["status", "version"], properties: { status: { enum: ["up"] } } },
                },
              },
            }
          : node,
      )
    fs.writeFileSync(path.join(dir, "contract.json"), JSON.stringify({ workflow }))

    const junitPath = path.join(dir, "junit.xml")
    const result = await run(["run", "contract.json", "--reporter-junit-export", junitPath])
    expect(result.code).toBe(EXIT_FAILED)
    expect(result.stdout).toContain("Response does not match the schema for status 200")
    expect(result.stdout).toContain("(root): Instance does not have required property \"version\".")
    expect(result.stdout).toContain("/status: Instance does not match any of")
    const junit = fs.readFileSync(junitPath, "utf8")
    expect(junit).toContain("Rule 1: prev response.body matchesSchema — fail (comparison-failed: 2 schema violations)")
    expect(junit).toContain("(root): Instance does not have required property \"version\".")
  })

  it("applies --timeout-request to every request", async () => {
    const result = await run(
      ["run", FIXTURE, "--env", "CI", "--var", `baseUrl=${baseUrl}/slow`, "--timeout-request", "50"],
      { APIWEAVE_SECRET_API_TOKEN: TOKEN },
    )

    expect(result.code).toBe(EXIT_FAILED)
    expect(result.stdout).toContain("Request timed out")
  })

  it("stops with exit 2 and names the missing secret before sending anything", async () => {
    const result = await run(["run", FIXTURE, "--env", "CI", "--var", `baseUrl=${baseUrl}`])

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("Nothing was sent")
    expect(result.stderr).toContain("secrets {{secrets.API_TOKEN}} have no value")
    expect(result.stderr).toContain("APIWEAVE_SECRET_API_TOKEN")
    expect(received).toEqual([])
  })

  it("also stops for a missing secret written with spaces, which the runner resolves the same", async () => {
    const spaced = path.join(dir, "spaced.aweproject")
    fs.writeFileSync(spaced, fs.readFileSync(FIXTURE, "utf8").replace("{{secrets.API_TOKEN}}", "{{ secrets.API_TOKEN }}"))
    const result = await run(["run", spaced, "--env", "CI", "--var", `baseUrl=${baseUrl}`])

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("secrets {{secrets.API_TOKEN}} have no value")
    expect(received).toEqual([])
  })

  it("stops with exit 2 naming an environment variable that is not set, before sending anything", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as {
      workflows: { nodes: { nodeId: string; config?: { url?: string } }[] }[]
    }
    project.workflows[0]!.nodes.find((node) => node.nodeId === "get-health")!.config!.url = "{{env.API_BASE}}/health.json"
    fs.writeFileSync(path.join(dir, "unset-env.aweproject"), JSON.stringify(project))

    const result = await run(["run", "unset-env.aweproject", "--env", "CI"], { APIWEAVE_SECRET_API_TOKEN: TOKEN })

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("Nothing was sent")
    expect(result.stderr).toContain("environment variables {{env.API_BASE}} are not set")
    expect(result.stderr).toContain("environment 'CI'")
    expect(result.stderr).toContain("--var NAME=value or --env-file")
    expect(result.stderr).not.toContain("{{secrets.API_TOKEN}}")
    expect(received).toEqual([])
  })

  it("stops with exit 2 when a run needs an environment and has none", async () => {
    const workflow = {
      workflowId: "wf_env",
      name: "Needs an environment",
      description: "",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "get", type: "http-request", position: { x: 240, y: 0 }, config: { method: "GET", url: "{{env.BASE_URL}}/health.json" } },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "get" }],
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    }
    fs.writeFileSync(path.join(dir, "no-environment.json"), JSON.stringify({ workflow }))

    const result = await run(["run", "no-environment.json"])

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("environment variables {{env.BASE_URL}} need an environment, and this run has none")
    expect(received).toEqual([])
  })

  describe("Postman collections", () => {
    const schema = "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"

    it("imports a Postman collection and environment on the fly, the token a secret from the environment", async () => {
      fs.writeFileSync(path.join(dir, "api.postman_collection.json"), JSON.stringify({
        info: { name: "Health API", schema },
        auth: { type: "bearer", bearer: [{ key: "token", value: "{{apiToken}}" }] },
        item: [{
          name: "Health",
          request: { method: "GET", url: "{{baseUrl}}/health.json" },
          event: [{ listen: "test", script: { exec: ["pm.test(\"up\", function () {", "  pm.response.to.have.status(200);", "});"] } }],
        }],
      }))
      fs.writeFileSync(path.join(dir, "ci.postman_environment.json"), JSON.stringify({
        name: "CI",
        values: [{ key: "baseUrl", value: baseUrl, enabled: true }],
      }))

      const result = await run(
        ["run", "api.postman_collection.json", "--env-file", "ci.postman_environment.json", "--env", "Postman: CI"],
        { APIWEAVE_SECRET_apiToken: TOKEN },
      )

      expect(result.stderr).toBe("")
      expect(result.code).toBe(EXIT_PASSED)
      expect(received).toEqual([`Bearer ${TOKEN}`])
      expect(result.stdout).toContain("Health")
    })

    it("says what it did not take over from a collection, and does not fill it", async () => {
      fs.writeFileSync(path.join(dir, "asks.postman_collection.json"), JSON.stringify({
        info: { name: "Asks", schema },
        item: [{ name: "r", request: { method: "GET", url: `${baseUrl}/health.json`, header: [{ key: "Authorization", value: "{{secrets.apiToken}}" }] } }],
      }))

      const result = await run(["run", "asks.postman_collection.json"], { APIWEAVE_SECRET_apiToken: TOKEN })

      expect(result.stderr).toContain("Not taken over from the collection: secrets.apiToken")
      expect(received).toEqual(["[not imported: secrets.apiToken]"])
    })

    it("exits 2 on a Collection v1 file, saying to re-export it", async () => {
      fs.writeFileSync(path.join(dir, "old.json"), JSON.stringify({ id: "x", name: "Old", order: [], requests: [] }))
      const result = await run(["run", "old.json"])

      expect(result.code).toBe(EXIT_USAGE)
      expect(result.stderr).toContain("Postman Collection v1")
    })
  })

  it.each([
    [["run", FIXTURE, "--env", "Prod"], "environment 'Prod' is not in the file (environments: CI)"],
    [["run", FIXTURE, "--workflow", "Nope"], "workflow 'Nope' is not in the project"],
    [["run", "missing.aweproject"], "cannot read"],
    [["run", FIXTURE, "--reporter", "xml"], "unknown reporter 'xml'"],
    [["run", FIXTURE, "--secret", TOKEN], "--secret expects KEY=value"],
    [["test", FIXTURE], "unknown command 'test'"],
    [["run", FIXTURE, "--nope"], "Unknown option '--nope'"],
    [[], "missing command"],
    [["run"], "missing <path> to run"],
    [["run", FIXTURE, "--project", "CLI smoke"], "--project picks a project of a workspace repository; this file is not one"],
    [["run", FIXTURE, "extra"], "unexpected argument 'extra'"],
    [["run", FIXTURE, "--timeout-request", "0"], "--timeout-request must be a positive whole number of milliseconds"],
    [["run", FIXTURE, "-n", "1.5"], "--iteration-count must be a positive whole number"],
  ])("exits 2 on a usage or config error: %j", async (argv, message) => {
    const result = await run(argv, { APIWEAVE_SECRET_API_TOKEN: TOKEN })

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain(message)
    expect(result.stderr).not.toContain(TOKEN)
    expect(received).toEqual([])
  })

  describe("data-driven runs", () => {
    /** The fixture project with its request reading `{{data.file}}` and `{{data.user}}`. */
    function writeDataProject(): void {
      const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as {
        workflows: { nodes: { nodeId: string; config?: { url?: string; headers?: { key: string; value: string }[] } }[] }[]
      }
      const request = project.workflows[0]!.nodes.find((node) => node.nodeId === "get-health")!
      request.config!.url = "{{env.baseUrl}}/{{data.file}}"
      request.config!.headers!.push({ key: "X-User", value: "{{data.user}}" })
      fs.writeFileSync(path.join(dir, "data.aweproject"), JSON.stringify(project))
    }

    it("runs once per CSV row, each with its own values", async () => {
      writeDataProject()
      fs.writeFileSync(path.join(dir, "rows.csv"), 'file,user\r\nhealth.json,ann\r\nhealth.json,"bob, jr"\r\nhealth.json,cy\r\n')

      const result = await run(["run", "data.aweproject", "-d", "rows.csv", "--var", `baseUrl=${baseUrl}`, "-r", "cli,junit"], {
        APIWEAVE_SECRET_API_TOKEN: TOKEN,
      })

      expect(result.stderr).toBe("")
      expect(result.code).toBe(EXIT_PASSED)
      expect(requests).toEqual(["/health.json ann", "/health.json bob, jr", "/health.json cy"])
      expect(result.stdout).toContain("Health check [iteration 3]")
      expect(result.stdout).toMatch(/Iterations\s+3\s+3\s+0/)
      const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
      expect(junit.match(/<testsuite /g)).toHaveLength(3)
      expect(junit).toContain('<testsuite name="Health check [iteration 2]"')
    })

    it("exits 1 when one iteration fails, runs the rest, and the JUnit report names it", async () => {
      writeDataProject()
      fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify([
        { file: "health.json", user: "ann" },
        { file: "down", user: "bob" },
        { file: "health.json", user: "cy" },
      ]))

      const result = await run(["run", "data.aweproject", "--iteration-data", "rows.json", "--var", `baseUrl=${baseUrl}`, "-r", "junit"], {
        APIWEAVE_SECRET_API_TOKEN: TOKEN,
      })

      expect(result.code).toBe(EXIT_FAILED)
      expect(requests).toHaveLength(3)
      const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
      expect(junit).toMatch(/<testsuite name="Health check \[iteration 2\]"[^>]* failures="1"/)
      expect(junit).toMatch(/<testsuite name="Health check \[iteration 3\]"[^>]* failures="0"/)
    })

    it("stops at the first failed iteration with --bail", async () => {
      writeDataProject()
      fs.writeFileSync(path.join(dir, "rows.csv"), "file,user\nhealth.json,ann\ndown,bob\nhealth.json,cy\n")

      const result = await run(["run", "data.aweproject", "-d", "rows.csv", "--bail", "--var", `baseUrl=${baseUrl}`], {
        APIWEAVE_SECRET_API_TOKEN: TOKEN,
      })

      expect(result.code).toBe(EXIT_FAILED)
      expect(requests).toEqual(["/health.json ann", "/down bob"])
      expect(result.stdout).not.toContain("[iteration 3]")
    })

    it("runs a single workflow n times with --iteration-count, or the data's first n rows", async () => {
      const plain = await run(["run", FIXTURE, "-n", "2", "--var", `baseUrl=${baseUrl}`], { APIWEAVE_SECRET_API_TOKEN: TOKEN })
      expect(plain.code).toBe(EXIT_PASSED)
      expect(requests).toHaveLength(2)

      requests = []
      writeDataProject()
      fs.writeFileSync(path.join(dir, "rows.csv"), "file,user\nhealth.json,ann\nhealth.json,bob\nhealth.json,cy\n")
      const cut = await run(["run", "data.aweproject", "-d", "rows.csv", "-n", "2", "--var", `baseUrl=${baseUrl}`], { APIWEAVE_SECRET_API_TOKEN: TOKEN })
      expect(cut.code).toBe(EXIT_PASSED)
      expect(requests).toEqual(["/health.json ann", "/health.json bob"])
    })

    it.each([
      ["rows.csv", "file,user\nhealth.json\n", "--iteration-data: CSV row 1 has 1 fields"],
      ["rows.json", "{}", "--iteration-data: JSON data must be an array of objects"],
      ["missing.csv", null, "--iteration-data: cannot read"],
    ])("exits 2 on a bad data file: %s", async (name, text, message) => {
      if (text !== null) fs.writeFileSync(path.join(dir, name), text)

      const result = await run(["run", FIXTURE, "-d", name], { APIWEAVE_SECRET_API_TOKEN: TOKEN })

      expect(result.code).toBe(EXIT_USAGE)
      expect(result.stderr).toContain(message)
      expect(requests).toEqual([])
    })
  })
})

describe("apiweave run — workspace repository", () => {
  const secretEnv = { APIWEAVE_SECRET_API_TOKEN: TOKEN }
  const withUrl = (url: string = baseUrl): string[] => ["--var", `baseUrl=${url}`]

  /** A copy of the checked-in repository the test may change. */
  let copies = 0
  function copyRepository(): string {
    const copy = path.join(dir, `repo-${(copies += 1)}`)
    fs.cpSync(REPOSITORY, copy, { recursive: true })
    return copy
  }

  /** What the HTML report says about the workflows that did not run: the counts, then name, project and reason of each. */
  function notRun(): string[] {
    const html = fs.readFileSync(path.join(dir, "apiweave-report.html"), "utf8")
    const details = /<details>[\s\S]*<\/details>/.exec(html)?.[0]
    if (details === undefined) return []
    const [, count, reasons] = /<summary><b>([^<]*)<\/b>([^<]*)<\/summary>/.exec(details)!
    const rows = details.matchAll(/<tr><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)
    return [`${count}${reasons}`, ...Array.from(rows, ([, ...cells]) => cells.join(" | "))]
  }

  it("lists in the HTML report what did not run and why: disabled, in no project, not chosen", async () => {
    const repository = copyRepository()
    const shop = path.join(repository, "projects", "shop-api--prj_shop.json")
    const project = JSON.parse(fs.readFileSync(shop, "utf8")) as { workflowOrder: { enabled: boolean; workflowId: string }[] }
    for (const row of project.workflowOrder) row.enabled = row.workflowId !== "wf_orders"
    fs.writeFileSync(shop, JSON.stringify(project))

    const result = await run(["run", repository, "--project", "Shop API", ...withUrl(), "-r", "html,junit"], secretEnv)
    expect(result.code).toBe(EXIT_PASSED)
    expect(notRun()).toEqual([
      "3 workflows did not run: 1 disabled, 1 in no project, 1 not chosen",
      "List orders | Shop API | Disabled in its project",
      "Standalone ping |  | In no project",
      "List invoices | Billing | Not chosen by --project or --workflow",
    ])
    // Pipelines count JUnit's cases: nothing is added there.
    expect(fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8").match(/<testsuite /g)).toHaveLength(1)

    await run(["run", repository, "--workflow", "Standalone ping", ...withUrl(), "-r", "html"])
    expect(notRun()[0]).toBe("3 workflows did not run: 3 not chosen")
  })

  it("says that a failure, --bail or a stop kept the rest from running", async () => {
    const repository = copyRepository()
    const shop = path.join(repository, "projects", "shop-api--prj_shop.json")
    fs.writeFileSync(shop, fs.readFileSync(shop, "utf8").replace("\"continueOnFail\": true", "\"continueOnFail\": false"))
    const down = [...withUrl(`${baseUrl}/down`), "-r", "html"]

    await run(["run", repository, "--project", "Shop API", ...down], secretEnv)
    expect(notRun()).toContain("List orders | Shop API | An earlier workflow of its project failed")

    // Billing fails first, so Shop API never starts.
    await run(["run", repository, "--bail", ...down], secretEnv)
    expect(notRun().slice(0, 3)).toEqual([
      "3 workflows did not run: 2 after a failure with --bail, 1 in no project",
      "Health check | Shop API | --bail stopped the run at the first failure",
      "List orders | Shop API | --bail stopped the run at the first failure",
    ])

    await runUntilHang(["run", repository, ...withUrl(`${baseUrl}/hang`), "-r", "html"])
    expect(notRun()[0]).toBe("3 workflows did not run: 2 because the run was stopped, 1 in no project")
  })

  it("counts a workflow that only ran because another one called it", async () => {
    const repository = copyRepository()
    const file = path.join(repository, "workflows", "list-invoices--wf_invoices.json")
    const workflow = JSON.parse(fs.readFileSync(file, "utf8")) as { nodes: { nodeId: string; type: string; config?: unknown }[] }
    const request = workflow.nodes.find((node) => node.type === "http-request")!
    Object.assign(request, { type: "workflow", config: { targetWorkflowId: "wf_standalone" } })
    fs.writeFileSync(file, JSON.stringify(workflow))

    await run(["run", repository, ...withUrl(), "-r", "html"], secretEnv)
    // The called one, and the two of Shop API.
    expect(requests).toHaveLength(3)
    expect(notRun()).toEqual([])
  })

  it("runs every project in the repository's order, as one report named after the workspace", async () => {
    const result = await run(["run", REPOSITORY, ...withUrl(), "-r", "cli,junit"], secretEnv)

    expect(result.code).toBe(EXIT_PASSED)
    // Billing's id sorts before Shop API's; the workflow outside any project is not part of a project run.
    expect(requests).toEqual(["/health.json billing-invoices", "/health.json shop-health", "/health.json shop-orders"])
    expect(received.filter((header) => header !== "")).toEqual([`Bearer ${TOKEN}`])
    expect(result.stdout.split("\n")[0]).toBe("Acme QA · completed")
    expect(result.stdout).toContain("Billing: List invoices")
    expect(result.stdout).toContain("Shop API: Health check")
    expect(result.stdout).toMatch(/Projects\s+2\s+2\s+0\s+0/)
    expect(result.stdout).not.toContain("Iterations")
    const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
    expect(junit).toContain('<testsuites name="Acme QA" tests="6" failures="0"')
    expect([...junit.matchAll(/<testsuite name="([^"]*)"/g)].map((match) => match[1])).toEqual([
      "Billing: List invoices",
      "Shop API: Health check",
      "Shop API: List orders",
    ])
  })

  it("says what the repository withheld, and never what it holds in secrets", async () => {
    const result = await run(["run", REPOSITORY, ...withUrl(), "-r", "junit"], secretEnv)

    expect(result.stderr).toContain(`apiweave: warning: Workflow 'List orders' has the placeholder "<SECRET>"`)
    expect(result.stderr).not.toContain(TOKEN)
  })

  it("runs one project picked by name or by id, as that project's report", async () => {
    const byName = await run(["run", REPOSITORY, "--project", "Shop API", ...withUrl()], secretEnv)
    expect(byName.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json shop-health", "/health.json shop-orders"])
    expect(byName.stdout.split("\n")[0]).toBe("Shop API · completed")
    expect(byName.stdout).not.toContain("Projects")

    requests = []
    // Billing needs no secret: only what would run is checked.
    const byId = await run(["run", REPOSITORY, "--project", "prj_billing", ...withUrl()])
    expect(byId.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json billing-invoices"])
  })

  it("exits 2 for an unknown project or an ambiguous one, listing what is there", async () => {
    const unknown = await run(["run", REPOSITORY, "--project", "Nope", ...withUrl()], secretEnv)
    expect(unknown.code).toBe(EXIT_USAGE)
    expect(unknown.stderr).toContain("project 'Nope' is not in the repository (projects: Billing (prj_billing), Shop API (prj_shop))")

    const repository = copyRepository()
    const shop = JSON.parse(fs.readFileSync(path.join(repository, "projects", "shop-api--prj_shop.json"), "utf8")) as Record<string, unknown>
    fs.writeFileSync(path.join(repository, "projects", "billing-too--prj_other.json"), JSON.stringify({ ...shop, projectId: "prj_other", name: "Billing", workflowOrder: [] }))
    const ambiguous = await run(["run", repository, "--project", "Billing", ...withUrl()], secretEnv)
    expect(ambiguous.code).toBe(EXIT_USAGE)
    expect(ambiguous.stderr).toContain("project 'Billing' is ambiguous in the repository")
    expect(requests).toEqual([])
  })

  it("runs one workflow by name or id, including one that is in no project", async () => {
    const outside = await run(["run", REPOSITORY, "--workflow", "Standalone ping", ...withUrl()])
    expect(outside.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json standalone-ci"])
    expect(outside.stdout.split("\n")[0]).toBe("Standalone ping · completed")

    requests = []
    const byId = await run(["run", REPOSITORY, "-w", "wf_invoices", ...withUrl()])
    expect(byId.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json billing-invoices"])

    requests = []
    const scoped = await run(["run", REPOSITORY, "--project", "Shop API", "--workflow", "Health check", ...withUrl()], secretEnv)
    expect(scoped.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json shop-health"])
  })

  it("exits 2 for a workflow that is unknown, ambiguous or outside the --project, naming the candidates", async () => {
    const unknown = await run(["run", REPOSITORY, "--workflow", "Nope", ...withUrl()])
    expect(unknown.code).toBe(EXIT_USAGE)
    expect(unknown.stderr).toContain("workflow 'Nope' is not in the repository (workflows:")
    expect(unknown.stderr).toContain("Standalone ping (wf_standalone)")

    const outside = await run(["run", REPOSITORY, "--project", "Billing", "--workflow", "Health check", ...withUrl()])
    expect(outside.code).toBe(EXIT_USAGE)
    expect(outside.stderr).toContain("workflow 'Health check' is not in project 'Billing' (workflows: List invoices (wf_invoices))")

    const repository = copyRepository()
    const invoices = fs.readFileSync(path.join(repository, "workflows", "list-invoices--wf_invoices.json"), "utf8")
    fs.writeFileSync(path.join(repository, "workflows", "list-invoices--wf_twin.json"), invoices.replace('"wf_invoices"', '"wf_twin"'))
    const ambiguous = await run(["run", repository, "--workflow", "List invoices", ...withUrl()])
    expect(ambiguous.code).toBe(EXIT_USAGE)
    expect(ambiguous.stderr).toContain("workflow 'List invoices' is ambiguous in the repository")
    expect(requests).toEqual([])
  })

  it("runs against an environment of the repository with --env", async () => {
    // The repository's own Staging, pointed at the test server by editing its file.
    const repository = copyRepository()
    const staging = path.join(repository, "environments", "staging--env_staging.json")
    fs.writeFileSync(staging, fs.readFileSync(staging, "utf8").replace("http://127.0.0.1:8787", baseUrl))
    const result = await run(["run", repository, "--workflow", "Standalone ping", "--env", "Staging"])
    expect(result.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json standalone-staging"])

    const unknown = await run(["run", REPOSITORY, "--env", "Prod", ...withUrl()], secretEnv)
    expect(unknown.code).toBe(EXIT_USAGE)
    expect(unknown.stderr).toContain("environment 'Prod' is not in the repository (environments:")
  })

  it("exits 2 naming the missing secret before sending anything, but only for what would run", async () => {
    const result = await run(["run", REPOSITORY, ...withUrl()])
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("secrets {{secrets.API_TOKEN}} have no value")
    expect(result.stderr).toContain("APIWEAVE_SECRET_API_TOKEN")
    expect(received).toEqual([])
  })

  it("exits 2 naming the file when the tree is invalid, and what is missing when it is not a repository", async () => {
    const repository = copyRepository()
    fs.writeFileSync(path.join(repository, "workflows", "list-orders--wf_orders.json"), "<<<<<<< HEAD\n")
    const invalid = await run(["run", repository, ...withUrl()], secretEnv)
    expect(invalid.code).toBe(EXIT_USAGE)
    expect(invalid.stderr).toContain("workflows/list-orders--wf_orders.json is not valid JSON")

    const misnamed = copyRepository()
    fs.renameSync(path.join(misnamed, "projects", "billing--prj_billing.json"), path.join(misnamed, "projects", "billing--prj_wrong.json"))
    const named = await run(["run", misnamed, ...withUrl()], secretEnv)
    expect(named.code).toBe(EXIT_USAGE)
    expect(named.stderr).toContain("projects/billing--prj_wrong.json: a file in projects/ must be named <name>--prj_billing.json")

    fs.rmSync(path.join(repository, ".apiweave"), { recursive: true })
    const notARepository = await run(["run", repository])
    expect(notARepository.code).toBe(EXIT_USAGE)
    expect(notARepository.stderr).toContain(`${repository} is not an APIWeave workspace repository: .apiweave/format.json is missing`)
    expect(requests).toEqual([])
  })

  it("leaves a README and git alone", async () => {
    const repository = copyRepository()
    fs.writeFileSync(path.join(repository, "README.md"), "Not part of the workspace.\n")
    fs.mkdirSync(path.join(repository, ".git"))
    fs.writeFileSync(path.join(repository, ".git", "HEAD"), "ref: refs/heads/main\n")

    const result = await run(["run", repository, "--project", "Billing", ...withUrl()])

    expect(result.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json billing-invoices"])
  })

  it("refuses what the format does not know under a record folder, naming it, rather than running without it", async () => {
    const repository = copyRepository()
    fs.mkdirSync(path.join(repository, "workflows", "archive"))
    const invoices = fs.readFileSync(path.join(repository, "workflows", "list-invoices--wf_invoices.json"), "utf8")
    fs.writeFileSync(path.join(repository, "workflows", "archive", "old--wf_old.json"), invoices.replace('"wf_invoices"', '"wf_old"'))

    const result = await run(["run", repository, ...withUrl()], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("workflows/archive/old--wf_old.json: only <name>--<id>.json files belong in workflows/, and not in subfolders")
    expect(requests).toEqual([])
  })

  it("refuses a link out of the repository, naming the path", async () => {
    const outside = path.join(dir, "outside")
    fs.cpSync(path.join(REPOSITORY, "environments"), outside, { recursive: true })
    const linked = copyRepository()
    fs.rmSync(path.join(linked, "environments"), { recursive: true })
    fs.symlinkSync(outside, path.join(linked, "environments"), "junction")
    const link = await run(["run", linked, "--env", "Staging", ...withUrl()], secretEnv)
    expect(link.code).toBe(EXIT_USAGE)
    expect(link.stderr).toContain("environments: must be a plain folder")
    expect(requests).toEqual([])

  })

  it("names a root file that cannot be read", async () => {
    const repository = copyRepository()
    fs.rmSync(path.join(repository, "workspace.json"))
    fs.mkdirSync(path.join(repository, "workspace.json"))

    const result = await run(["run", repository, ...withUrl()], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("workspace.json: must be a plain file")
    expect(result.stderr).not.toContain("EISDIR")
  })

  it("exits 2, not 1, for a workflow saved with an environment the repository does not hold, unless --env names one", async () => {
    const repository = copyRepository()
    const file = path.join(repository, "workflows", "standalone-ping--wf_standalone.json")
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"env_ci"', '"env_user_scoped"'))

    const result = await run(["run", repository, "--workflow", "Standalone ping", ...withUrl()])
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("workflow 'Standalone ping' is saved with environment 'env_user_scoped', which is not in the repository. Pass --env <name>")
    expect(requests).toEqual([])

    const named = await run(["run", repository, "--workflow", "Standalone ping", "--env", "CI", ...withUrl()])
    expect(named.code).toBe(EXIT_PASSED)
    expect(requests).toEqual(["/health.json standalone-ci"])

    // Only what would run is checked.
    requests = []
    const other = await run(["run", repository, "--project", "Billing", ...withUrl()])
    expect(other.code).toBe(EXIT_PASSED)
  })
  it("skips a project with no enabled workflow with a line on stderr, but not when it is the one asked for", async () => {
    const repository = copyRepository()
    fs.writeFileSync(
      path.join(repository, "projects", "empty--prj_empty.json"),
      `${JSON.stringify({ projectId: "prj_empty", name: "Empty", description: null, color: null, workflowOrder: [] }, null, 2)}\n`,
    )

    const result = await run(["run", repository, ...withUrl(), "-r", "cli,junit"], secretEnv)
    expect(result.code).toBe(EXIT_PASSED)
    expect(result.stderr).toContain("apiweave: skipped project 'Empty': it has no enabled workflows")
    const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
    expect([...junit.matchAll(/<testsuite name="([^"]*)"/g)].map((match) => match[1])).toEqual([
      "Billing: List invoices",
      "Shop API: Health check",
      "Shop API: List orders",
    ])
    expect(requests).toHaveLength(3)
    expect(result.stdout).toMatch(/Projects\s+2\s+2\s+0\s+0/)

    requests = []
    const asked = await run(["run", repository, "--project", "Empty", ...withUrl()], secretEnv)
    expect(asked.code).toBe(EXIT_USAGE)
    expect(asked.stderr).toContain("project 'Empty' has no enabled workflows to run")
    expect(requests).toEqual([])
  })

  it("exits 2 when no project has anything to run", async () => {
    const repository = copyRepository()
    for (const project of ["billing--prj_billing", "shop-api--prj_shop"]) {
      const file = path.join(repository, "projects", `${project}.json`)
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { workflowOrder: { enabled: boolean }[] }
      fs.writeFileSync(file, JSON.stringify({ ...parsed, workflowOrder: parsed.workflowOrder.map((item) => ({ ...item, enabled: false })) }))
    }

    const result = await run(["run", repository, ...withUrl()], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("no project of the repository has an enabled workflow to run")
  })

  it("refuses iterations over several projects, and names --project", async () => {
    const result = await run(["run", REPOSITORY, "-n", "2", ...withUrl()], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("pick one with --project <name|id>")
    expect(requests).toEqual([])

    const one = await run(["run", REPOSITORY, "--project", "Shop API", "-n", "2", ...withUrl()], secretEnv)
    expect(one.code).toBe(EXIT_PASSED)
    expect(requests).toHaveLength(4)
    expect(one.stdout).toMatch(/Iterations\s+2\s+2\s+0\s+0/)
    expect(one.stdout).not.toContain("Projects")
  })

  it.each([
    [[], 3],
    [["--bail"], 1],
  ])("runs the next project after a failed one unless --bail: %j", async (flags, sent) => {
    const result = await run(["run", REPOSITORY, ...withUrl(`${baseUrl}/down`), ...flags, "-r", "cli,junit"], secretEnv)

    expect(result.code).toBe(EXIT_FAILED)
    expect(received).toHaveLength(sent)
    expect(result.stdout).toMatch(sent === 3 ? /Projects\s+2\s+0\s+2\s+0/ : /Projects\s+1\s+0\s+1\s+0/)
    // A suite is named the same whether or not the other projects ran.
    const junit = fs.readFileSync(path.join(dir, "apiweave-report.xml"), "utf8")
    expect([...junit.matchAll(/<testsuite name="([^"]*)"/g)].map((match) => match[1])[0]).toBe("Billing: List invoices")
  })
})

describe("apiweave run — network flags", () => {
  let tlsServer: TestServer
  let mtlsServer: TestServer
  let proxy: TestProxy
  const secretEnv = { APIWEAVE_SECRET_API_TOKEN: TOKEN }

  beforeAll(async () => {
    tlsServer = await startHttpsServer()
    mtlsServer = await startHttpsServer(true)
    proxy = await startConnectProxy()
  })

  afterAll(async () => {
    await Promise.all([tlsServer.close(), mtlsServer.close(), proxy.close()])
  })

  beforeEach(() => {
    proxy.tunnels.length = 0
  })

  const against = (server: TestServer, ...flags: string[]): string[] => ["run", FIXTURE, "--env", "CI", "--var", `baseUrl=${server.url}`, ...flags]

  it("trusts a private CA with --ca-cert, and fails the TLS handshake without it", async () => {
    const without = await run(against(tlsServer), secretEnv)
    expect(without.code).toBe(EXIT_FAILED)
    expect(without.stdout).toContain("TLS handshake")

    const trusted = await run(against(tlsServer, "--ca-cert", fixturePath("ca.pem")), secretEnv)
    expect(trusted.stderr).toBe("")
    expect(trusted.code).toBe(EXIT_PASSED)
  })

  it("presents a client certificate with --client-cert, its passphrase read as a secret", async () => {
    const ca = ["--ca-cert", fixturePath("ca.pem")]
    expect((await run(against(mtlsServer, ...ca), secretEnv)).code).toBe(EXIT_FAILED)

    const pem = await run(against(mtlsServer, ...ca, "--client-cert", `127.0.0.1=${fixturePath("client.pem")},${fixturePath("client.key")}`), secretEnv)
    expect(pem.code).toBe(EXIT_PASSED)

    const pfx = await run(
      against(mtlsServer, ...ca, "--client-cert", `127.0.0.1=${fixturePath("client.pfx")},PFX_PASS`),
      { ...secretEnv, APIWEAVE_SECRET_PFX_PASS: PFX_PASSPHRASE },
    )
    expect(pfx.code).toBe(EXIT_PASSED)
  })

  it.each([
    [["--client-cert", "no-equals-sign"], "--client-cert must look like"],
    [["--client-cert", `127.0.0.1=${fixturePath("client.pem")}`], "needs its key file"],
    [["--client-cert", `127.0.0.1=${fixturePath("client.pfx")},PFX_PASS`], "missing secret PFX_PASS"],
    [["--client-cert", `127.0.0.1=${fixturePath("client.pfx")}`], "Client certificate for 127.0.0.1"],
    [["--ca-cert", fixturePath("missing.pem")], "cannot read"],
    [["--proxy", "socks5://127.0.0.1:1080"], "the proxy must be an http:// or https:// URL"],
  ])("exits 2 on unusable network flags: %s", async (flags, message) => {
    const result = await run(against(tlsServer, ...flags), secretEnv)
    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain(message)
  })

  it("sends requests through --proxy, or HTTPS_PROXY, and honours NO_PROXY", async () => {
    const ca = ["--ca-cert", fixturePath("ca.pem")]
    expect((await run(against(tlsServer, ...ca, "--proxy", proxy.url), secretEnv)).code).toBe(EXIT_PASSED)
    expect(proxy.tunnels).toEqual([new URL(tlsServer.url).host])

    expect((await run(against(tlsServer, ...ca), { ...secretEnv, HTTPS_PROXY: proxy.url })).code).toBe(EXIT_PASSED)
    expect(proxy.tunnels).toHaveLength(2)

    expect((await run(against(tlsServer, ...ca), { ...secretEnv, HTTPS_PROXY: proxy.url, NO_PROXY: "127.0.0.1" })).code).toBe(EXIT_PASSED)
    expect(proxy.tunnels).toHaveLength(2)
  })

  it("sends a gRPC node through --proxy, or HTTPS_PROXY, and honours NO_PROXY", async () => {
    const grpcServer = await startGrpcServer()
    const workflow = {
      name: "gRPC through the network",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "rpc", type: "grpc", label: "shop.Orders/GetOrder", position: { x: 240, y: 0 },
          config: {
            target: grpcServer.target,
            service: "shop.Orders",
            method: "GetOrder",
            schemaSource: "proto",
            protoFiles: TEST_PROTO_FILES,
            message: '{"order_id": "o1"}',
          },
        },
        { nodeId: "end", type: "end", position: { x: 480, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "rpc" },
        { edgeId: "e2", source: "rpc", target: "end" },
      ],
      variables: {},
      tags: [],
    }
    fs.writeFileSync(path.join(dir, "grpc.json"), JSON.stringify({ workflow }))
    try {
      const grpcRun = (...flags: string[]): Promise<{ code: number; stdout: string; stderr: string }> => run(["run", "grpc.json", ...flags])

      expect((await grpcRun("--proxy", proxy.url)).code).toBe(EXIT_PASSED)
      expect(proxy.tunnels).toEqual([grpcServer.target])

      expect((await grpcRun()).code).toBe(EXIT_PASSED)
      expect(proxy.tunnels).toHaveLength(1)

      expect((await run(["run", "grpc.json"], { HTTPS_PROXY: proxy.url })).code).toBe(EXIT_PASSED)
      expect(proxy.tunnels).toHaveLength(2)

      expect((await run(["run", "grpc.json"], { HTTPS_PROXY: proxy.url, NO_PROXY: "127.0.0.1" })).code).toBe(EXIT_PASSED)
      expect(proxy.tunnels).toHaveLength(2)
    } finally {
      await grpcServer.close()
    }
  })
})

describe("apiweave run — load mode", () => {
  const base = (): string[] => ["run", FIXTURE, "--workflow", "Health check", "--var", `baseUrl=${baseUrl}`]
  const secretEnv = { APIWEAVE_SECRET_API_TOKEN: TOKEN }

  it("runs n iterations at the given concurrency and reports per-node latency", async () => {
    const result = await run([...base(), "-c", "3", "-n", "9"], secretEnv)

    expect(result.code).toBe(EXIT_PASSED)
    expect(requests).toHaveLength(9)
    expect(result.stdout).toMatch(/Latency/)
    expect(result.stdout).toMatch(/p95/)
    expect(result.stdout).toMatch(/Throughput/)
  })

  it("exits 1 when a threshold is breached and 0 when it holds", async () => {
    const breached = await run([...base(), "-c", "2", "-n", "4", "--threshold", "p95<0"], secretEnv)
    expect(breached.code).toBe(EXIT_FAILED)
    expect(breached.stdout).toContain("Thresholds breached")

    const held = await run([...base(), "-c", "2", "-n", "4", "--threshold", "p95<60000", "--threshold", "errors<1%"], secretEnv)
    expect(held.code).toBe(EXIT_PASSED)
  })

  it("stops starting iterations after --duration", async () => {
    const result = await run([...base(), "-c", "1", "--duration", "300ms"], secretEnv)

    expect(result.code).toBe(EXIT_PASSED)
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.length).toBeLessThan(100_000)
  })

  it("writes an HTML report with a latency table", async () => {
    const result = await run([...base(), "-c", "2", "-n", "4", "-r", "html", "--reporter-html-export", "load.html"], secretEnv)

    expect(result.code).toBe(EXIT_PASSED)
    const html = fs.readFileSync(path.join(dir, "load.html"), "utf8")
    expect(html).toContain("<h2>Latency")
    expect(html).toContain("<th class=\"num\">p99</th>")
  })

  it.each([
    [["--duration", "5s"], "belong to load mode"],
    [["-c", "2", "--threshold", "bogus"], "--threshold: invalid threshold"],
    [["-c", "2", "--duration", "soon"], "--duration must be a positive time"],
    [["-c", "2"], "needs --iteration-count, --iteration-data or --duration"],
  ])("exits 2 on bad load options: %j", async (extra, message) => {
    const result = await run([...base(), ...extra], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain(message)
    expect(requests).toEqual([])
  })

  it("refuses a project run", async () => {
    const result = await run(["run", FIXTURE, "-c", "2", "-n", "2", "--var", `baseUrl=${baseUrl}`], secretEnv)

    expect(result.code).toBe(EXIT_USAGE)
    expect(result.stderr).toContain("load mode runs one workflow")
  })
})

describe("apiweave run — snapshot identity across invocations", () => {
  let snapshotServer: http.Server
  let snapshotBody: string
  let snapshotUrl: string

  beforeAll(async () => {
    snapshotServer = http.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).end(snapshotBody)
    })
    await new Promise<void>((resolve) => snapshotServer.listen(0, "127.0.0.1", resolve))
    snapshotUrl = `http://127.0.0.1:${(snapshotServer.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise((resolve) => snapshotServer.close(resolve))
  })

  /** A workflow export with no `workflowId`, like a hand-written file or another tool's. */
  function writeExport(file: string): void {
    const workflow = {
      name: "Snapshot identity",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "get", type: "http-request", label: "GET /", position: { x: 240, y: 0 }, config: { method: "GET", url: `${snapshotUrl}/` } },
        { nodeId: "check", type: "assertion", label: "Matches baseline", position: { x: 480, y: 0 }, config: { assertions: [{ source: "prev", path: "response.body", operator: "matchesSnapshot" }] } },
        { nodeId: "end", type: "end", position: { x: 720, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "get" },
        { edgeId: "e2", source: "get", target: "check" },
        { edgeId: "e3", source: "check", target: "end", sourceHandle: "pass" },
      ],
      variables: {},
      tags: [],
    }
    fs.writeFileSync(path.join(dir, file), JSON.stringify({ workflow }))
  }

  it("compares against the baseline the previous invocation recorded, for an export without a workflowId", async () => {
    writeExport("export.json")
    const snapshots = path.join(dir, "baselines.json")
    snapshotBody = JSON.stringify({ status: "ok" })

    const recorded = await run(["run", "export.json", "--snapshots", snapshots])
    expect(recorded.code).toBe(EXIT_PASSED)
    const baseline = fs.readFileSync(snapshots, "utf8")
    expect(Object.keys((JSON.parse(baseline) as { workflows: object }).workflows)).toHaveLength(1)

    // The file is rewritten only when a baseline is recorded or updated: a run that compares leaves it byte for byte.
    const compared = await run(["run", "export.json", "--snapshots", snapshots])
    expect(compared.code).toBe(EXIT_PASSED)
    expect(fs.readFileSync(snapshots, "utf8")).toBe(baseline)

    snapshotBody = JSON.stringify({ status: "changed" })
    const changed = await run(["run", "export.json", "--snapshots", snapshots])
    expect(changed.code).toBe(EXIT_FAILED)
    expect(fs.readFileSync(snapshots, "utf8")).toBe(baseline)
  })

  it("does the same for a project bundle", async () => {
    const project = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as { workflows: Array<Record<string, unknown>> }
    writeExport("export.json")
    const exported = JSON.parse(fs.readFileSync(path.join(dir, "export.json"), "utf8")) as { workflow: Record<string, unknown> }
    project.workflows = [{ ...exported.workflow, workflowId: "wf_snapshot", selectedEnvironmentId: null }]
    const bundle = { ...project, project: { ...(project as unknown as { project: object }).project, workflowOrder: [{ workflowId: "wf_snapshot", order: 0, enabled: true, continueOnFail: false }] } }
    fs.writeFileSync(path.join(dir, "project.aweproject"), JSON.stringify(bundle))
    const snapshots = path.join(dir, "baselines.json")
    snapshotBody = JSON.stringify({ status: "ok" })

    const first = await run(["run", "project.aweproject", "--snapshots", snapshots])
    expect(first.stderr).toBe("")
    expect(first.code).toBe(EXIT_PASSED)
    const baseline = fs.readFileSync(snapshots, "utf8")
    expect((await run(["run", "project.aweproject", "--snapshots", snapshots])).code).toBe(EXIT_PASSED)
    expect(fs.readFileSync(snapshots, "utf8")).toBe(baseline)
    snapshotBody = JSON.stringify({ status: "changed" })
    expect((await run(["run", "project.aweproject", "--snapshots", snapshots])).code).toBe(EXIT_FAILED)
  })
})

it("does not quote a secrets file it cannot parse", async () => {
  fs.writeFileSync(path.join(dir, "secrets.json"), '{"K": FAKEsecret1}')
  const result = await run(["run", FIXTURE, "--secrets-file", "secrets.json"])
  expect(result.code).toBe(EXIT_USAGE)
  expect(result.stderr).toContain("secrets.json is not valid JSON")
  expect(result.stderr).not.toContain("FAKE")
})
