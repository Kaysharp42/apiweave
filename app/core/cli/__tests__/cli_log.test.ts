import { execFile } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import http2 from "node:http2"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { runCli } from "../cli"
import { logText } from "../../runner/log_text"

/** A CI log reads nothing of this as text: every line of it wants to be a command or to hide one. */
const HOSTILE = [
  "down",
  "::warning title=from the tested system::it wrote this",
  "\r  ::add-mask::a\u2028::stop-commands::b\u2029\u200b::error::c",
  "##vso[task.setvariable variable=PWNED]yes ##[group]d",
  "\u0085##TeamCity[setParameter name='env.A' value='b']",
  "\u001b[0Ksection_start:1:e\r\u001b[0Kf\u001b[1A\u001b[2K",
].join("\n")

/**
 * Lines a CI system would obey, or that could hide others. A parser may pass
 * over any character that is not printable ASCII, so a command is looked for
 * without them; controls and direction overrides must not be there at all.
 */
function obeyed(output: string): string[] {
  return output.split("\n").filter((line) =>
    /^\s*::|##(?:\[|vso\[|teamcity\[)/i.test(line.replace(/[^\t -~]/g, "")) || /(?!\t)[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(line))
}

/** Characters a comparison by culture can pass over, those `logText` keeps among them. */
const PASSED_OVER = ["\u200c", "\u200d", "\ufe0f", "\u{e0100}", "\u200e", "\u200f", "\u061c", "\u{e0067}", "\ufeff", "\u200b", "\u00ad", "\u0591", "\u0640"]

describe("logText", () => {
  it.each([
    ["GitHub Actions", ["::error::x", "  ::add-mask::x", "\u00a0\u200d::x", "\u200b::x", "a\r::x", "a\u2028::x", "##[group]x", "x ##[error]y", "#\u200b#[x"]],
    ["Azure Pipelines", ["##vso[task.setvariable variable=a]b", "> x ##VSO[y]", "###vso[x]", "##v\u00adso[x]"]],
    ["TeamCity", ["##teamcity[setParameter name='a' value='b']", "x ##TEAMCITY[y]"]],
    ["GitLab", ["\u001b[0Ksection_start:1:a\r\u001b[0Kx", "\u009b0Ksection_end:1:a\r\u009b0K"]],
  ])("leaves %s nothing to obey", (_system, texts) => {
    for (const text of texts) {
      expect(obeyed(logText`${text}`), JSON.stringify(text)).toEqual([])
      expect(obeyed(logText`      ${text}`), JSON.stringify(text)).toEqual([])
    }
  })

  it("finds a command through any character a parser may pass over", () => {
    for (const c of PASSED_OVER) {
      for (const text of [`:${c}:x`, `${c}::x`, ` ${c} ::x`, `a #${c}#[x`, `##${c}[x`, `##v${c}so[x`, `#${c}${c}#${c}#vso[x`]) {
        expect(obeyed(logText`${text}`), JSON.stringify(text)).toEqual([])
      }
    }
  })

  it("leaves harmless text as it is", () => {
    for (const text of [
      "a::b std::vector", "## heading ## [1] C# #[x]", "a\tb", "héllo — “quotes” ✔ 100%", "Ärger::x", "日本語 std::x",
      "👨‍👩‍👧 ❤️ 1️⃣ 🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} می‌خواهم",
      "שלום\u200f! \u200eabc \u061c١٢", "葛\u{e0100}城", "\ufeffname",
    ]) {
      expect(logText`${text}`).toBe(text)
    }
  })

  it("replaces a repeat mark except where kana or kanji stand before it", () => {
    for (const mark of ["\u3031", "\u3033", "\u3035", "\u309d", "\u30fc", "\u30fd", "\uff70"]) {
      expect(logText`:${mark}x`).toBe(":\uFFFDx")
      expect(logText`${`#${mark}${mark}[x`}`).toBe("#\uFFFD\uFFFD[x")
    }
    expect(logText`${"コーヒー すゝめ 佐々木ー ﾛｰﾙ"}`).toBe("コーヒー すゝめ 佐々木ー ﾛｰﾙ")
  })

  it("takes a long run of repeat marks in one pass", () => {
    const started = Date.now()

    logText`${"\u30fc".repeat(100_000)}`

    expect(Date.now() - started).toBeLessThan(2000)
  })

  it("takes a line whose `::` follows only characters a parser might pass over for a command", () => {
    expect(logText`${"エラー::x"}`).toBe("| エラー::x")
  })

  it("replaces what overrides a line's direction or hides in it", () => {
    for (const c of ["\u202a", "\u202e", "\u2066", "\u2069", "\u200b", "\u00ad", "\u001b", "\u0000", "\u009b", "\u061e", "\u2057"]) {
      expect(logText`a${c}b`).toBe("a\uFFFDb")
    }
  })

  it("keeps lines apart, each further one behind a mark of ours", () => {
    expect(logText`> ${"one\r\ntwo\n\nthree"}`).toBe("> one\n| two\n| \n| three")
  })
})

let server: http.Server
let url: string
let received = HOSTILE
let onRequest: () => void
let dir: string

beforeAll(async () => {
  server = http.createServer((_request, response) => {
    onRequest()
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: received }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
  received = HOSTILE
  onRequest = () => undefined
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-log-"))
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

async function run(argv: readonly string[], env: Record<string, string> = {}, isTTY = false): Promise<{ stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  await runCli(argv, {
    env,
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text), isTTY },
    stderr: { write: (text: string) => (stderr += text) },
  })
  return { stdout, stderr }
}

/** A one-request workflow export, and its file name. */
function workflowFile({ name = "Log", label = "call", script = "" } = {}): string {
  const workflow = {
    workflowId: "wf_log",
    name,
    description: "",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "call", type: "http-request", label, position: { x: 0, y: 0 }, config: { method: "GET", url, scripts: { postResponse: script } } },
      { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
    ],
    edges: [
      { edgeId: "e1", source: "start", target: "call" },
      { edgeId: "e2", source: "call", target: "end" },
    ],
    variables: {},
    tags: [],
    selectedEnvironmentId: null,
  }
  fs.writeFileSync(path.join(dir, "log.json"), JSON.stringify({ workflow }))
  return "log.json"
}

const RECEIVED = "const status = aw.response.json().status\n"

describe("apiweave run, what it prints of the tested system", () => {
  it.each([
    ["console.log", 'console.log(status)\naw.test("up", () => aw.expect(1).toBe(2))', "      > down\n| ::warning title=from the tested system::it wrote this\n"],
    ["a thrown error", "throw new Error(status)", "down\n| ::warning title=from the tested system::it wrote this\n"],
    ["a failed check's received value", 'aw.test("up", () => aw.expect(status).toBe("ok"))', 'expected "down\\n::warning'],
    ["a test's name", "aw.test(status, () => aw.expect(1).toBe(2))", 'Test "down\\n::warning'],
  ])("cannot command the CI system through %s", async (_source, script, shown) => {
    const { stdout, stderr } = await run(["run", workflowFile({ script: RECEIVED + script })])

    expect(stdout).toContain(shown)
    expect(obeyed(stdout + stderr)).toEqual([])
  })

  it("cannot be commanded through a workflow's name or a step's, in the report and the latency table", async () => {
    const file = workflowFile({ name: HOSTILE, label: HOSTILE })

    for (const argv of [["run", file], ["run", file, "-n", "2", "-c", "1"]]) {
      const { stdout } = await run(argv)
      expect(stdout).toContain("| ::warning title=from the tested system::it wrote this")
      expect(obeyed(stdout)).toEqual([])
    }
  })

  it("cannot be commanded through a warning or an error on stderr", async () => {
    // A project's name has a limit, so a short hostile one.
    const name = "down\n::warning::a ##vso[b]"
    const repository = path.join(dir, "repository")
    fs.cpSync(path.join(__dirname, "..", "__fixtures__", "workspace-repo"), repository, { recursive: true })
    fs.writeFileSync(
      path.join(repository, "projects", "empty--prj_empty.json"),
      JSON.stringify({ projectId: "prj_empty", name, description: null, color: null, workflowOrder: [] }),
    )
    const warned = await run(["run", repository, "--var", `baseUrl=${url}`], { APIWEAVE_SECRET_API_TOKEN: "token-1234" })
    const refused = await run(["run", repository, "--project", name])

    expect(warned.stderr).toContain("skipped project 'down\n| ::warning")
    expect(refused.stderr).toContain("project 'down\n| ::warning")
    expect(obeyed(warned.stderr + refused.stderr)).toEqual([])
  })

  it("adds only its own colours on a terminal", async () => {
    const { stdout } = await run(["run", workflowFile({ script: RECEIVED + "throw new Error(status)" })], {}, true)

    expect(stdout).toContain("\u001b[31m")
    expect(obeyed(stdout.replace(/\u001b\[(?:0|1|2|31|32|33)m/g, ""))).toEqual([])
  })

  it("masks a secret that holds such characters or stands next to them, and joins none back together", async () => {
    const secret = "pa\u001b[2Kss##vso[one\r\ntwo\u200bthree"
    const plain = "hunter2-token"
    received = `\u200b${secret}\u001b ${plain}\r${plain}\u2028 ${plain.slice(0, 6)}\u200b${plain.slice(6)}`

    const { stdout, stderr } = await run(["run", workflowFile({ script: RECEIVED + "throw new Error(status)" })], {
      APIWEAVE_SECRET_HARD: secret,
      APIWEAVE_SECRET_PLAIN: plain,
    })

    expect(stdout).toContain("\uFFFD<SECRET>\uFFFD <SECRET>\n| <SECRET>\n| ")
    for (const part of [plain, "one", "two", "three"]) expect(stdout + stderr).not.toContain(part)
    expect(obeyed(stdout + stderr)).toEqual([])
  })
  it("masks a secret on stderr before making it safe: in an error and in a note", async () => {
    const secret = "pa##vso[ss"
    const env = { APIWEAVE_SECRET_HARD: secret, APIWEAVE_SECRET_API_TOKEN: "token-1234" }
    const repository = path.join(dir, "repository")
    fs.cpSync(path.join(__dirname, "..", "__fixtures__", "workspace-repo"), repository, { recursive: true })
    fs.writeFileSync(
      path.join(repository, "projects", "empty--prj_empty.json"),
      JSON.stringify({ projectId: "prj_empty", name: secret, description: null, color: null, workflowOrder: [] }),
    )

    const noted = await run(["run", repository, "--var", `baseUrl=${url}`], env)
    const refused = await run(["run", repository, "--project", "Billing", "--env", secret], env)

    expect(noted.stderr).toContain("skipped project '<SECRET>'")
    expect(refused.stderr).toContain("environment '<SECRET>'")
    expect(noted.stderr + refused.stderr).not.toContain("vso[ss")
  })

  it("cannot be commanded through the path of a report", async () => {
    const file = workflowFile()
    const env = { APIWEAVE_SECRET_HARD: "hunter2-token" }

    const { stdout, stderr } = await run(["run", file, "--reporter-junit-export", "##vso[a].xml"], env)

    expect(stdout).toContain("JUnit report: ")
    expect(obeyed(stdout + stderr)).toEqual([])
  })
})

const APP = path.join(__dirname, "..", "..", "..")

/** The CLI as a process of its own, as `bin.ts` sets it up, with `preload` run before it. */
function runBin(file: string, env: Record<string, string | undefined>, preload = ""): Promise<{ code: unknown; stdout: string; stderr: string }> {
  // A CommonJS entry, so that `tsx` loads the sources the way the bundle runs.
  const entry = path.join(dir, "entry.cjs")
  fs.writeFileSync(entry, `${preload}\nrequire(${JSON.stringify(path.join(APP, "core", "cli", "bin.ts"))})\n`)
  const argv = ["--require", "tsx/cjs", entry, "run", path.join(dir, file)]
  return new Promise((resolve) => {
    execFile(process.execPath, argv, { cwd: APP, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))
  })
}

/** What a library or Node itself might do while a request is under way. */
const onEachRequest = (body: string): string => `
const said = "x\\n::add-mask::a\\n##vso[task.setvariable variable=P]b\\r##[group]c\\u001b[2K " + process.env.APIWEAVE_SECRET_PLAIN
require("node:diagnostics_channel").subscribe("undici:request:create", () => { ${body} })
`

describe("apiweave as a process", () => {
  const env = { APIWEAVE_SECRET_PLAIN: "hunter2-token" }

  it("refuses a Node.js that is too old, and runs nothing", async () => {
    const preload = "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '22.14.0' } }); require('node:tls').getCACertificates = undefined"

    const { code, stdout, stderr } = await runBin(workflowFile(), env, preload)

    expect({ code, stdout }).toEqual({ code: 2, stdout: "" })
    expect(stderr).toBe("apiweave: found Node.js 22.14.0, but the APIWeave CLI needs Node.js 22.15 or newer (on the 23 line, 23.10 or newer).\n")
  }, 30_000)

  it("masks and makes safe what Node and libraries print by themselves", async () => {
    const preload = onEachRequest("console.log(said); console.error('%s', said); process.stderr.write(Buffer.from(said)); process.stderr.write('##'); process.stderr.write('[group]y'); process.emitWarning(said)")

    const { code, stdout, stderr } = await runBin(workflowFile(), env, preload)

    expect(code).toBe(0)
    expect(stdout).toContain("x\n| ::add-mask::a")
    expect(stderr).toMatch(/\(node:\d+\) Warning: x/)
    expect(stdout + stderr).not.toContain("hunter2")
    expect(obeyed(stdout + stderr)).toEqual([])
  }, 30_000)

  it("masks and makes safe an uncaught error, with its cause and inner errors", async () => {
    const preload = onEachRequest(
      "setImmediate(() => { throw new AggregateError([new Error('inner ' + said)], 'outer', { cause: new Error('root ' + said) }) })",
    )

    const { code, stdout, stderr } = await runBin(workflowFile(), env, preload)

    expect(code).toBe(1)
    for (const part of ["apiweave: AggregateError: outer", "Error: inner x", "Error: root x", "<SECRET>"]) expect(stderr).toContain(part)
    expect(stdout + stderr).not.toContain("hunter2")
    expect(obeyed(stdout + stderr)).toEqual([])
  }, 30_000)

  it("does not print all that hangs on an uncaught error", async () => {
    const preload = onEachRequest("setImmediate(() => { throw Object.assign(new Error('outer'), { request: { a: { b: { c: 'far down' } } } }) })")

    const { stderr } = await runBin(workflowFile(), env, preload)

    expect(stderr).toContain("Error: outer")
    expect(stderr).not.toContain("far down")
  }, 30_000)

  it("masks and makes safe an uncaught error that cannot be inspected", async () => {
    const preload = onEachRequest(
      "setImmediate(() => { throw Object.assign(new Error('bad ' + said), { [require('node:util').inspect.custom]() { throw new Error('no') } }) })",
    )

    const { code, stdout, stderr } = await runBin(workflowFile(), env, preload)

    expect(code).toBe(1)
    expect(stderr).toContain("apiweave: an error that cannot be shown: Error: bad x")
    expect(stderr).toContain("<SECRET>")
    expect(stdout + stderr).not.toContain("hunter2")
    expect(obeyed(stdout + stderr)).toEqual([])
  }, 30_000)

  it("keeps its colours on a terminal", async () => {
    const { stdout } = await runBin(workflowFile(), { ...env, NO_COLOR: undefined }, "process.stdout.isTTY = true")

    expect(stdout).toContain("\u001b[32m")
  }, 30_000)

  it("prints nothing of the metadata a gRPC server sends, and makes it safe for who asks for the library's log", async () => {
    const value = "##vso[task.setvariable variable=PWNED]yes hunter2-token \u00e9"
    const rpc = http2.createServer().on("stream", (stream) => {
      stream.respond({ ":status": 200, "content-type": "application/grpc", "x-a": value }, { waitForTrailers: true })
      stream.on("wantTrailers", () => stream.sendTrailers({ "grpc-status": "0" }))
      stream.end(Buffer.alloc(5))
    })
    await new Promise<void>((resolve) => rpc.listen(0, "127.0.0.1", resolve))
    const file = workflowFile()
    const saved = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as { workflow: { nodes: object[] } }
    saved.workflow.nodes[1] = {
      nodeId: "call",
      type: "grpc",
      position: { x: 0, y: 0 },
      config: {
        target: `127.0.0.1:${(rpc.address() as AddressInfo).port}`,
        service: "s.S",
        method: "G",
        message: "{}",
        schemaSource: "proto",
        protoFiles: { "s.proto": 'syntax = "proto3"; package s; message M {} service S { rpc G(M) returns (M); }' },
      },
    }
    fs.writeFileSync(path.join(dir, file), JSON.stringify(saved))

    const quiet = await runBin(file, env)
    const asked = await runBin(file, { ...env, GRPC_VERBOSITY: "DEBUG" })
    const askedForNode = await runBin(file, { ...env, GRPC_NODE_VERBOSITY: "DEBUG" })
    rpc.close()

    expect(quiet).toMatchObject({ code: 0, stderr: "" })
    expect(quiet.stdout).toContain("Log · completed")
    expect(asked.stderr).toContain("Failed to add metadata entry x-a: # #vso[task.setvariable variable=PWNED]yes <SECRET>")
    expect(obeyed(asked.stdout + asked.stderr)).toEqual([])
    expect(askedForNode.stderr).toContain("Failed to add metadata entry")
  }, 30_000)
})
