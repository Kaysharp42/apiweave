// Run real workflows with a built or installed `apiweave` and fail unless each
// ends the way it must: the passing one passes, and every other one fails at the
// step it names, for the reason it names. A run that passes when it must fail is
// a false pass, the one fault a testing tool cannot ship. Node built-ins only, so
// a release job needs no `npm ci`.
//
//   node scripts/check-cli.mjs <path to apiweave.cjs> [chrome|msedge|chromium]
//
// Set KEEP=1 to keep the reports, evidence and console output of every run.
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { MUST_FAIL, PASSWORD, TOKEN } from "./check-cli-cases.mjs"
import { startFixtureServer } from "./check-cli-server.mjs"

// Every run hanging must still end here, and be reported, within the CI job's 15 minutes.
const RUN_LIMIT_MS = 35_000
const PASSING = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-cli-passing.json")
const SECRETS = { APIWEAVE_SECRET_TOKEN: TOKEN, APIWEAVE_SECRET_PASSWORD: PASSWORD }

const [cliArgument, browser = "chrome"] = process.argv.slice(2)
// The CLI runs in a scratch folder, so a relative path must be resolved here.
const cli = path.resolve(cliArgument ?? "")
if (!cli.endsWith(".cjs") || !existsSync(cli)) {
  console.error("Usage: node scripts/check-cli.mjs <path to apiweave.cjs> [browser]\nPass the .cjs file itself, not the `apiweave` command or its .cmd shim.")
  process.exit(2)
}

const server = await startFixtureServer()
const dir = mkdtempSync(path.join(tmpdir(), "apiweave-check-"))

/** One run of the CLI as its own process, with what it printed and the steps its JUnit report lists. */
async function run(file, name, onStart = () => {}) {
  const out = path.join(dir, name)
  const junit = path.join(out, "junit.xml")
  const args = [
    cli, "run", file, "--browser", browser,
    "--var", `BASE_URL=${server.baseUrl}`, "--var", `CLOSED_URL=${server.closedUrl}`,
    "--reporter", "cli,junit,html", "--reporter-junit-export", junit, "--reporter-html-export", path.join(out, "report.html"),
    "--evidence-dir", path.join(out, "evidence"),
  ]
  const started = Date.now()
  const child = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, ...SECRETS } })
  onStart(child)
  let output = ""
  child.stdout.on("data", (chunk) => (output += chunk))
  child.stderr.on("data", (chunk) => (output += chunk))
  let timedOut = false
  let drop
  const limit = setTimeout(() => {
    timedOut = true
    kill(child)
    // A process the CLI left behind can hold the pipes open, and `close` waits for them.
    drop = setTimeout(() => {
      child.stdout.destroy()
      child.stderr.destroy()
    }, 5_000)
  }, RUN_LIMIT_MS)
  const [code, signal] = await new Promise((resolve) => child.on("close", (...result) => resolve(result)))
  clearTimeout(limit)
  clearTimeout(drop)
  writeFileSync(path.join(dir, `${name}.txt`), output)
  const ended = timedOut ? `no result within ${RUN_LIMIT_MS / 1000} s` : code === null ? `killed by ${signal}` : `exit ${code}`
  return { code, ended, output, steps: existsSync(junit) ? stepsOf(readFileSync(junit, "utf8")) : [], ms: Date.now() - started }
}

/** Windows ends one process at a time, so the whole tree has to be named. Elsewhere the browser exits when the CLI's pipe closes. */
function kill(child) {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" })
  else child.kill("SIGKILL")
}

/** Our own JUnit writer's test cases, in order: name, failure text when it failed, and whether it was skipped. */
function stepsOf(xml) {
  const entities = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }
  const text = (value) => value.replace(/&(?:#(\d+)|(\w+));/g, (whole, code, name) => (code ? String.fromCharCode(code) : (entities[name] ?? whole)))
  return [...xml.matchAll(/<testcase [^>]*?\bname="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, name, body = ""]) => {
    const failure = /<failure[^>]*>([\s\S]*?)<\/failure>/.exec(body)
    return { name: text(name), failure: failure === null ? null : text(failure[1]), skipped: body.includes("<skipped") }
  })
}

/** A chain start → steps → end; an assertion continues from its pass branch. */
function workflow(name, steps) {
  const nodes = [{ nodeId: "start", type: "start" }, ...steps.map((step, index) => ({ nodeId: `n${index + 1}`, ...step })), { nodeId: "end", type: "end" }]
  const edges = nodes.slice(1).map((node, index) => ({
    edgeId: `e${index}`,
    source: nodes[index].nodeId,
    target: node.nodeId,
    ...(nodes[index].type === "assertion" ? { sourceHandle: "pass" } : {}),
  }))
  return {
    workflow: {
      workflowId: `wf_${name.replace(/\W+/g, "_")}`,
      name,
      description: "",
      nodes: nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })),
      edges,
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    },
  }
}

const shorten = (text) => {
  const line = text.trim().split("\n").join(" | ")
  return line.length > 160 ? `${line.slice(0, 157)}...` : line
}

/** The workflow with every main step: exit 0, and every one of its steps really ran. */
async function checkPassing() {
  const labels = JSON.parse(readFileSync(PASSING, "utf8")).workflow.nodes.filter((node) => !["start", "end"].includes(node.type)).map((node) => node.label)
  const result = await run(PASSING, "passing")
  const ran = new Set(result.steps.filter((step) => !step.skipped && step.failure === null).map((step) => step.name))
  const missing = labels.filter((label) => !ran.has(label))
  const failed = result.steps.find((step) => step.failure !== null)
  return {
    name: "passing workflow",
    ok: result.code === 0 && missing.length === 0,
    expected: `exit 0, all ${labels.length} steps passed`,
    got: `${result.ended}, ${labels.length - missing.length} of ${labels.length} steps passed${failed ? `; "${failed.name}": ${shorten(failed.failure)}` : ""}`,
    result,
  }
}

const failuresOf = (result) => result.steps.filter((step) => step.failure !== null)

/** Exit 1 must be one step failing for its reason; exit 2 means the CLI refused to start, and the reason is what it printed. */
function failedAsItMust(result, { fails, because, code = 1 }) {
  if (result.code !== code) return false
  if (code !== 1) return because.test(result.output)
  const failed = failuresOf(result)
  return failed.length === 1 && failed[0].name === fails && because.test(failed[0].failure)
}

function whatHappened(result) {
  if (result.code === 0) return "exit 0 (FALSE PASS)"
  const failed = failuresOf(result)
  const where = failed.map((step) => `"${step.name}"`).join(", ")
  return `${result.ended}${where ? ` at ${where}` : ""}: ${shorten(failed[0]?.failure ?? result.output)}`
}

async function checkMustFail(mustFail, index) {
  const { name, steps, fails, because, code = 1 } = mustFail
  const file = path.join(dir, `case-${index}.json`)
  writeFileSync(file, JSON.stringify(workflow(name, steps)))
  const result = await run(file, `case-${index}`)
  const expected = `exit ${code}${code === 1 ? ` at "${fails}"` : ""}: ${because}`
  return { name, ok: failedAsItMust(result, mustFail), expected, got: whatHappened(result), result }
}

/** A cancelled CI job: a signal while a page is loading in the second of three workflows. */
async function checkStopped(signal) {
  const get = (label) => ({ type: "http-request", label, config: { method: "GET", url: "{{env.BASE_URL}}/api/item" } })
  const hang = { type: "browser", label: "Open a page that never loads", config: { action: "navigate", url: "{{env.BASE_URL}}/api/hang" } }
  const workflows = [["First", get("First request")], ["Second", hang], ["Third", get("Third request")]].map(([name, step]) => workflow(name, [step]).workflow)
  const order = workflows.map(({ workflowId }, index) => ({ workflowId, order: index, enabled: true, continueOnFail: true }))
  const file = path.join(dir, "stopped.aweproject")
  writeFileSync(file, JSON.stringify({
    schemaVersion: "2.0", type: "aweproject", workflows, environments: [], secretReferences: [],
    project: { projectId: "prj_stopped", name: "Stopped", description: "", color: "#6366f1", workflowOrder: order },
  }))
  const result = await run(file, `stopped-${signal}`, (child) => server.onHang(() => child.kill(signal)))
  const outcome = result.steps.map((step) => `${step.name}: ${step.skipped ? "skipped" : step.failure === null ? "passed" : "failed"}`).join(", ")
  const expected = "First request: passed, Open a page that never loads: skipped, Run: failed, Third: skipped"
  return { name: `stopped by ${signal}`, ok: result.code === 1 && outcome === expected, expected: `exit 1; ${expected}`, got: result.code === 0 ? "exit 0 (FALSE PASS)" : `${result.ended}; ${outcome}`, result }
}

/** Files of any run, console output included, in which a secret can be read. */
function leaks() {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      const content = readFileSync(file)
      return content.includes(TOKEN) || content.includes(PASSWORD)
    })
    .map((file) => path.relative(dir, file))
}

/** A folder that cannot be deleted (a process still in it, on Windows) is no reason to fail a release. */
function discard() {
  if (process.env.KEEP !== undefined) return console.log(`Kept ${dir}`)
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  } catch (error) {
    console.warn(`Warning: could not delete ${dir}: ${error.message}`)
  }
}

function report(checks, leaked) {
  const wrong = checks.filter((check) => !check.ok)
  for (const check of wrong) console.log(`\n--- output of "${check.name}" ---\n${check.result.output.replace(/^/gm, "  | ")}`)
  console.log("")
  for (const check of checks) {
    console.log(`${check.ok ? "ok  " : "FAIL"} ${check.name} (${(check.result.ms / 1000).toFixed(1)} s)`)
    console.log(`       expected  ${check.expected}\n       got       ${check.got}`)
  }
  if (leaked.length > 0) console.log(`FAIL a secret is readable in:\n  ${leaked.join("\n  ")}`)
  const problems = [...wrong.map((check) => check.name), ...(leaked.length > 0 ? ["a secret leaked"] : [])]
  console.log(problems.length === 0 ? `\nAll ${checks.length} checks behaved.` : `\n${problems.length} wrong: ${problems.join(", ")}`)
  process.exitCode = problems.length === 0 ? 0 : 1
}

try {
  const checks = [await checkPassing()]
  for (const [index, mustFail] of MUST_FAIL.entries()) checks.push(await checkMustFail(mustFail, index))
  // Windows cannot send a signal to a process: it can only end it.
  if (process.platform !== "win32") for (const signal of ["SIGINT", "SIGTERM"]) checks.push(await checkStopped(signal))
  report(checks, leaks())
} finally {
  server.close()
  discard()
}
