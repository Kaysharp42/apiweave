import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import type { Response } from "undici"
import type { JsonValue } from "@shared/types/JsonValue"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import type { ContractMode } from "@shared/types/ContractMode"
import { FileSnapshotStore } from "../runner/snapshot_file"
import type { Environment } from "@shared/types/Environment"
import type { StorageSettings } from "@shared/types/StorageSettings"
import type { Workflow } from "@shared/types/Workflow"
import { nameSlug } from "@shared/workspace-repo/format"
import { version } from "../../package.json"
import { initDatabase } from "../db"
import { readCheckedOutCommit } from "../git/code_folder"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  ProjectRunRepository,
  RunRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../repositories"
import { ScopeResolver } from "../services/scope_resolver"
import { RunInputChecker, missingRunInputsSummary, secretStateOf } from "../services/run_input_check"
import { ImportService, WorkflowBundleSchema } from "../services/import_service"
import { ProjectExportService, type ProjectBundle } from "../services/project_export_service"
import { parseWorkspace, type WorkspaceSnapshot } from "../services/workspace_repo_format"
import { WorkspaceRepoImporter } from "../services/workspace_repo_import"
import { readWorkspaceTree } from "../git/workspace_tree"
import { convertPostmanCollection, isPostmanCollection } from "../services/postman_import"
import { isPostmanEnvironment, parseDotenv } from "@shared/env-file/envFile"
import { DynamicFunctions } from "../runner/dynamic_functions"
import { reachableWorkflows } from "../runner/reachable_workflows"
import { filesSentBy, isInGitFolder, realFile } from "../runner/run_files"
import { SafeHttp, type SafeFetchOptions, type SafeRequestInit } from "../runner/safe_http"
import { logText, type LogText } from "../runner/log_text"
import { loadCaCertificates, loadClientCertificate, type NetworkConfig } from "../runner/network"
import { RunScheduler } from "../runner/scheduler"
import { ProjectRunner, planProjectRun } from "../runner/project_runner"
import { downstreamOf } from "../runner/resume"
import { buildConsoleReport, buildReport, type ReportFrame, type ReportInput, type SingleReportInput } from "../runner/reporters"
import { ArtifactFiles } from "./artifact_files"
import { readCi, readRunOrigin } from "./ci_context"
import { writeEvidence, type WrittenEvidence } from "./evidence"
import { planWorkflows, workflowsNotRun, type PlannedWorkflow } from "./not_run"
import type { CliProgram, FinishedRun, PreparedOutput, RunOutput } from "./program"
import { readProxy } from "./proxy"
import { testFiles } from "./test_files"
import { browserNetwork } from "../runner/browser/network"
import type { BrowserLaunchSettings } from "../runner/browser/session"
import { MAX_ITERATION_DATA_BYTES, parseIterationData, type IterationRow } from "@shared/iteration-data/iterationData"
import { formatThreshold, parseThreshold, type Threshold } from "../runner/thresholds"
import { MAX_LOAD_ITERATIONS, assertLoadable, buildLoadRun, startLoadRun } from "../runner/load"
import { generateId } from "../id"
import { createSecretMasker, type SecretMasker } from "../runner/secret_masker"
import { maskOwn, ReportFrameShape, ReportInputShape, StoredRunShape } from "../runner/run_mask"
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema"
import { analyzeWorkflowGraph } from "@shared/analysis/workflow_graph_analyzer"
import { leftOutSteps } from "@shared/analysis/left_out_steps"
import { CryptoRandomProvider, WallClockProvider } from "../runner/harness/providers"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { BrowserChannelSchema } from "@shared/zod-schemas/BrowserChannelSchema"

/**
 * The command line CI uses: `apiweave run <file>`, the headless runner. Plain
 * Node — no Electron, keychain or MCP — so it runs under the `node` a CI image
 * already has. Another program can be built on it (see `program.ts`).
 *
 * CI has no APIWeave database, so the run starts from files: a workspace
 * repository (a folder holding `.apiweave/format.json`, the tree the app's
 * version history commits), a workflow export, a `.aweproject` project
 * bundle, or a Postman Collection v2.1, converted the way the app's Postman
 * import does. They are imported through the app's own import services into
 * an in-memory SQLite database that disappears with the process, then run by
 * the same scheduler and project runner as the app. Git is never involved: a
 * repository is read as files, so a checkout is all CI needs. Files carry
 * secret references only; the
 * values come from the environment (`APIWEAVE_SECRET_<NAME>`), `--secret` or
 * `--secrets-file` and stay in memory. Every line written, and every report,
 * goes through the run's secret masker, and what is written through `logText`
 * or the console report (see ../runner/log_text.ts).
 *
 * Exit codes: 0 every run passed, 1 a test failed, 2 usage or configuration
 * error (nothing ran), or a report could not be written.
 */

export interface CliIo {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly cwd: string
  readonly stdout: { write(text: LogText): unknown; readonly isTTY?: boolean }
  readonly stderr: { write(text: LogText): unknown }
  /** Told the run's secret masker, for what is printed outside `runCli`. */
  readonly onMask?: (mask: (text: string) => string) => void
  /** Aborted to stop early: the runs are cancelled and the reports written with what there is. */
  readonly stop?: AbortSignal
}

export const EXIT_PASSED = 0
export const EXIT_FAILED = 1
export const EXIT_USAGE = 2

/** Prefix of the environment variables that carry secret values: `APIWEAVE_SECRET_API_TOKEN` is `{{secrets.API_TOKEN}}`. */
export const SECRET_ENV_PREFIX = "APIWEAVE_SECRET_"

const REPORTERS = new Set(["cli", "junit", "html"])

const runUsage = (name: string): LogText => logText`Usage: ${name} run <path> [options]

Runs a workspace repository (a folder holding .apiweave/format.json: every
project, or the one picked with --project), a workflow export (.json), a
project bundle (.aweproject) or a Postman Collection v2.1
(.postman_collection.json) and exits 0 when every run passes, 1 when a test
fails, 2 on a usage or config error.

Options:
      --project <name|id>         Run one project of a workspace repository
  -w, --workflow <name|id>        Run one workflow of a repository (of the
                                  --project, when given) or of a bundle
  -e, --env <name>                Environment to run against, by name
      --env-file <file>           Environment variables, JSON object or dotenv
                                  (a Postman environment, for a Postman collection)
      --var <key=value>           Set an environment variable (repeatable)
      --secret <NAME=value>       Secret value (repeatable)
      --secrets-file <file>       Secret values, JSON object or dotenv
      --allow-file <path>         Let the tests read and send this file, or the
                                  files of this folder (repeatable). They may
                                  always read what is in their own folder or git
                                  checkout, except .git
  -r, --reporter <list>           cli, junit, html; comma separated (default cli)
      --reporter-junit-export <path>  JUnit XML file (default apiweave-report.xml)
      --reporter-html-export <path>   HTML file (default apiweave-report.html)
      --evidence-dir <dir>        Write each failed browser step's screenshot and
                                  ARIA snapshot here; the reports link them
      --shard <i>/<n>             Name this run part i of n in the reports; it
                                  does not choose the tests, --project does
  -d, --iteration-data <file>     Run once per row of a CSV or JSON array file;
                                  each row's values are {{data.<column>}}
  -n, --iteration-count <n>       Run n times (with --iteration-data: its first n rows)
  -c, --concurrency <n>           Load mode: run n iterations at once and report
                                  per-node latency percentiles and throughput.
                                  Needs --workflow (or a single-workflow file) and
                                  --iteration-count, --iteration-data or --duration
      --duration <time>           Load mode: stop starting iterations after this
                                  long (30s, 500ms, 2m; a bare number is seconds)
      --ramp-up <time>            Load mode: grow from 1 to --concurrency over this long
      --threshold <expr>          Load mode: fail (exit 1) when breached, e.g.
                                  p95<500, errors<1%, throughput>20 (repeatable;
                                  metrics: min mean p50 p90 p95 p99 max errors throughput)
      --bail                      Stop at the first failed workflow, iteration or project
      --timeout-request <ms>      Timeout for every request, overriding each node's
      --snapshots <file>          Snapshot baselines file (default: .apiweave-snapshots.json)
      --update-snapshots          Record every snapshot baseline again instead of comparing
      --contract <off|warn|fail>  Override every node's contract check (default: each node's
                                  own setting, fail for OpenAPI-imported nodes)
      --browser <name>            Browser for browser steps: chrome, msedge, chromium
                                  or firefox (default: the first of chrome, msedge
                                  and chromium that starts)
      --headed                    Show the browser window while browser steps run
  -k, --insecure                  Do not verify TLS certificates
      --proxy <url>               Send requests through this proxy (default: the
                                  HTTPS_PROXY or HTTP_PROXY variable; NO_PROXY applies)
      --ca-cert <file>            Also trust this CA certificate, PEM (repeatable)
      --use-system-ca             Also trust the operating system's certificate store
      --client-cert <spec>        Client certificate (mTLS) for a host (repeatable):
                                  host=cert.pem,key.pem[,PASSPHRASE_SECRET] or
                                  host=client.pfx[,PASSPHRASE_SECRET]; host may be
                                  *.example.com and may end in :port
      --version                   Print the version
  -h, --help                      Show this help

Secrets are read from ${SECRET_ENV_PREFIX}<NAME> environment variables too.
`

const APIWEAVE: CliProgram = { name: "apiweave", title: "APIWeave CLI", version }

export const USAGE = runUsage(APIWEAVE.name)

/** The output's help is the program's own text, so it is not made safe line by line. */
function usageOf({ name, output }: CliProgram): LogText {
  return output === undefined ? runUsage(name) : (`${runUsage(name)}\n${output.help}` as LogText)
}

/** The database lasts one invocation, and `--evidence-dir` reads every run of it at the end: nothing is trimmed. */
const KEEP_EVERY_RUN: StorageSettings = {
  ...DEFAULT_STORAGE_SETTINGS,
  runsPerWorkflow: Number.MAX_SAFE_INTEGER,
  runMaxAgeDays: null,
  passedScreenshotRuns: null,
}

class UsageError extends Error {}

export async function runCli(argv: readonly string[], io: CliIo, program: CliProgram = APIWEAVE): Promise<number> {
  let mask = <T>(value: T): T => value
  const fail = (message: string): number => {
    io.stderr.write(logText`${program.name}: ${mask(message)}\n`)
    return EXIT_USAGE
  }
  if (program.output !== undefined) assertOwnOptions(program.name, program.output.options)
  let options: CliOptions | "help" | "version"
  try {
    options = parseCliArgs(argv, io.cwd, program.output?.options)
  } catch (error) {
    const code = fail(errorMessage(error))
    for (const text of [logText`\n`, usageOf(program), logText`\n`]) io.stderr.write(text)
    return code
  }
  if (options === "help") {
    io.stdout.write(usageOf(program))
    return EXIT_PASSED
  }
  if (options === "version") {
    io.stdout.write(logText`${program.version}\n`)
    return EXIT_PASSED
  }
  try {
    const secrets = collectSecrets(options, io.env)
    const masker = createSecretMasker(secrets.values())
    mask = masker
    io.onMask?.(mask)
    const code = await execute(options, secrets, io, masker, program)
    if (io.stop?.aborted !== true) return code
    io.stderr.write(logText`${program.name}: stopped early; the reports hold what ran until then\n`)
    return EXIT_FAILED
  } catch (error) {
    return fail(errorMessage(error))
  }
}

export interface CliOptions {
  readonly file: string
  readonly project: string | undefined
  readonly workflow: string | undefined
  readonly env: string | undefined
  readonly envFile: string | undefined
  readonly vars: readonly string[]
  readonly secrets: readonly string[]
  readonly secretsFile: string | undefined
  readonly allowedFiles: readonly string[]
  readonly reporters: ReadonlySet<string>
  readonly junitPath: string
  readonly htmlPath: string
  /** Where failed browser steps' screenshots and ARIA snapshots are written; absent: nowhere. */
  readonly evidenceDir: string | undefined
  /** `<i>/<n>`: a label only. */
  readonly shard: string | undefined
  readonly iterationData: string | undefined
  readonly iterationCount: number | undefined
  readonly concurrency: number | undefined
  readonly durationMs: number | undefined
  readonly rampUpMs: number | undefined
  readonly thresholds: readonly Threshold[]
  readonly bail: boolean
  readonly timeoutMs: number | undefined
  readonly contract: ContractMode | undefined
  /** Where snapshot baselines are read and written. */
  readonly snapshotsPath: string
  readonly updateSnapshots: boolean
  /** Absent: the first of Chrome, Edge and Chromium that starts. */
  readonly browser: BrowserChannel | undefined
  readonly headed: boolean
  readonly insecure: boolean
  readonly proxy: string | undefined
  readonly caCerts: readonly string[]
  readonly useSystemCa: boolean
  readonly clientCerts: readonly string[]
  /** Every option as it was given, those of a program's output too. */
  readonly values: Readonly<Record<string, string | boolean | readonly (string | boolean)[] | undefined>>
}

/** The options of `run` itself. */
const RUN_OPTIONS = {
  project: { type: "string" },
  workflow: { type: "string", short: "w" },
  env: { type: "string", short: "e" },
  "env-file": { type: "string" },
  var: { type: "string", multiple: true },
  secret: { type: "string", multiple: true },
  "secrets-file": { type: "string" },
  "allow-file": { type: "string", multiple: true },
  reporter: { type: "string", short: "r" },
  "reporter-junit-export": { type: "string" },
  "reporter-html-export": { type: "string" },
  "evidence-dir": { type: "string" },
  shard: { type: "string" },
  "iteration-data": { type: "string", short: "d" },
  "iteration-count": { type: "string", short: "n" },
  concurrency: { type: "string", short: "c" },
  duration: { type: "string" },
  "ramp-up": { type: "string" },
  threshold: { type: "string", multiple: true },
  bail: { type: "boolean" },
  "timeout-request": { type: "string" },
  contract: { type: "string" },
  snapshots: { type: "string" },
  "update-snapshots": { type: "boolean" },
  browser: { type: "string" },
  headed: { type: "boolean" },
  insecure: { type: "boolean", short: "k" },
  proxy: { type: "string" },
  "ca-cert": { type: "string", multiple: true },
  "use-system-ca": { type: "boolean" },
  "client-cert": { type: "string", multiple: true },
  version: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const

/** A conflict is a programming error, even when the user never supplies the option. */
function assertOwnOptions(program: string, options: RunOutput["options"]): void {
  for (const [name, { short }] of Object.entries(options)) {
    if (Object.hasOwn(RUN_OPTIONS, name)) throw new Error(`${program}: run already uses --${name}`)
    if (short !== undefined && Object.values(RUN_OPTIONS).some((option) => "short" in option && option.short === short)) {
      throw new Error(`${program}: run already uses -${short}; choose another short option for --${name}`)
    }
  }
}

function parseCliArgs(argv: readonly string[], cwd: string, outputOptions: RunOutput["options"] | undefined): CliOptions | "help" | "version" {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: { ...outputOptions, ...RUN_OPTIONS },
  })
  if (values.help === true) return "help"
  if (values.version === true) return "version"
  const file = runFileArgument(positionals)
  const reporters = parseReporters(values.reporter, values["reporter-junit-export"], values["reporter-html-export"])
  const timeoutMs = positiveInteger(values["timeout-request"], "--timeout-request must be a positive whole number of milliseconds")
  const iterationCount = positiveInteger(values["iteration-count"], "--iteration-count must be a positive whole number")
  const contract = parseContract(values.contract)
  const browser = values.browser === undefined ? undefined : BrowserChannelSchema.safeParse(values.browser)
  if (browser !== undefined && !browser.success) throw new UsageError("--browser must be chrome, msedge, chromium or firefox")
  const snapshotsPath = path.resolve(cwd, values.snapshots ?? ".apiweave-snapshots.json")
  const concurrency = positiveInteger(values.concurrency, "--concurrency must be a positive whole number")
  const durationMs = parseDuration(values.duration, "--duration")
  const rampUpMs = parseDuration(values["ramp-up"], "--ramp-up")
  const thresholds = (values.threshold ?? []).map((expression) => {
    try {
      return parseThreshold(expression)
    } catch (error) {
      throw new UsageError(`--threshold: ${errorMessage(error)}`)
    }
  })
  if (concurrency === undefined && (durationMs !== undefined || rampUpMs !== undefined || thresholds.length > 0)) {
    throw new UsageError("--duration, --ramp-up and --threshold belong to load mode: add --concurrency <n>")
  }
  const resolve = (target: string | undefined): string | undefined => (target === undefined ? undefined : path.resolve(cwd, target))
  return {
    file: path.resolve(cwd, file),
    project: values.project,
    workflow: values.workflow,
    env: values.env,
    envFile: resolve(values["env-file"]),
    vars: values.var ?? [],
    secrets: values.secret ?? [],
    secretsFile: resolve(values["secrets-file"]),
    allowedFiles: (values["allow-file"] ?? []).map((file) => path.resolve(cwd, file)),
    reporters,
    junitPath: path.resolve(cwd, values["reporter-junit-export"] ?? "apiweave-report.xml"),
    htmlPath: path.resolve(cwd, values["reporter-html-export"] ?? "apiweave-report.html"),
    evidenceDir: resolve(values["evidence-dir"]),
    shard: parseShard(values.shard),
    iterationData: resolve(values["iteration-data"]),
    iterationCount,
    concurrency,
    durationMs,
    rampUpMs,
    thresholds,
    bail: values.bail === true,
    timeoutMs,
    contract,
    snapshotsPath,
    updateSnapshots: values["update-snapshots"] === true,
    browser: browser?.data,
    headed: values.headed === true,
    insecure: values.insecure === true,
    proxy: values.proxy,
    caCerts: (values["ca-cert"] ?? []).map((file) => path.resolve(cwd, file)),
    useSystemCa: values["use-system-ca"] === true,
    clientCerts: values["client-cert"] ?? [],
    values,
  }
}

/** The `<path>` of `run <path>`, the only command. */
function runFileArgument(positionals: readonly string[]): string {
  const [command, file, ...rest] = positionals
  if (command !== "run") throw new UsageError(command === undefined ? "missing command" : `unknown command '${command}'`)
  if (file === undefined) throw new UsageError("missing <path> to run")
  if (rest.length > 0) throw new UsageError(`unexpected argument '${rest[0]}'`)
  return file
}

function parseReporters(list: string | undefined, junitExport: string | undefined, htmlExport: string | undefined): Set<string> {
  const reporters = new Set((list ?? "cli").split(",").map((name) => name.trim()).filter((name) => name !== ""))
  for (const name of reporters) {
    if (!REPORTERS.has(name)) throw new UsageError(`unknown reporter '${name}' (use cli, junit or html)`)
  }
  // Naming an export path asks for that report.
  if (junitExport !== undefined) reporters.add("junit")
  if (htmlExport !== undefined) reporters.add("html")
  return reporters
}

/** `30s`, `500ms`, `2m`; a bare number is seconds. Whole milliseconds, at least 1. */
function parseDuration(raw: string | undefined, flag: string): number | undefined {
  if (raw === undefined) return undefined
  const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(raw.trim())
  const ms = match === null ? 0 : Math.round(Number(match[1]) * (match[2] === "ms" ? 1 : match[2] === "m" ? 60_000 : 1000))
  if (ms < 1) throw new UsageError(`${flag} must be a positive time such as 30s, 500ms or 2m`)
  return ms
}

function positiveInteger(raw: string | undefined, message: string): number | undefined {
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new UsageError(message)
  return value
}

function parseContract(raw: string | undefined): ContractMode | undefined {
  if (raw === undefined) return undefined
  if (raw === "off" || raw === "warn" || raw === "fail") return raw
  throw new UsageError(`--contract must be one of off, warn or fail, got '${raw}'`)
}

/**
 * `--proxy` (or the HTTPS_PROXY / HTTP_PROXY variables, with NO_PROXY),
 * `--ca-cert`, `--use-system-ca`, `--client-cert` and `--insecure`, loaded. A
 * client certificate's passphrase is a secret name, read like any other secret.
 * Verification lives here, not in the HTTP client, so WebSocket and gRPC get it too.
 */
function networkConfig(options: CliOptions, secrets: ReadonlyMap<string, string>, env: CliIo["env"], cwd: string): NetworkConfig {
  const proxy = readProxy(options.proxy, env)
  const clientCertificates = options.clientCerts.map((spec) => {
    const separator = spec.indexOf("=")
    const files = separator < 0 ? [] : spec.slice(separator + 1).split(",").map((part) => part.trim())
    if (separator <= 0 || files.length === 0 || files[0] === "") {
      throw new UsageError(`--client-cert must look like host=cert.pem,key.pem[,PASSPHRASE_SECRET] or host=client.pfx[,PASSPHRASE_SECRET], got '${spec}'`)
    }
    const isPfx = /\.(pfx|p12)$/i.test(files[0]!)
    const [first, second] = files.map((file) => path.resolve(cwd, file))
    const secretName = isPfx ? files[1] : files[2]
    if (!isPfx && second === undefined) throw new UsageError(`--client-cert ${spec}: a PEM certificate needs its key file after it`)
    const passphrase = secretName === undefined ? undefined : secrets.get(secretName)
    if (secretName !== undefined && passphrase === undefined) {
      throw new UsageError(`--client-cert ${spec}: missing secret ${secretName}. Set ${SECRET_ENV_PREFIX}${secretName} or pass --secret ${secretName}=value.`)
    }
    return loadClientCertificate({
      host: spec.slice(0, separator),
      ...(isPfx ? { pfxFile: first! } : { certFile: first!, keyFile: second! }),
      ...(passphrase === undefined ? {} : { passphrase }),
    })
  })
  return {
    ...proxy,
    ca: loadCaCertificates(options.caCerts),
    useSystemCa: options.useSystemCa,
    ...(options.insecure ? { rejectUnauthorized: false } : {}),
    clientCertificates,
  }
}

/** Later sources win: `--secrets-file`, then `APIWEAVE_SECRET_*`, then `--secret`. A Map, so a name like `constructor` is just a name. */
function collectSecrets(options: CliOptions, env: CliIo["env"]): Map<string, string> {
  const secrets = new Map<string, string>()
  if (options.secretsFile !== undefined) {
    for (const [name, value] of Object.entries(readKeyValueFile(options.secretsFile, "--secrets-file"))) {
      if (typeof value !== "string") throw new UsageError(`--secrets-file: the value of '${name}' must be a string`)
      secrets.set(name, value)
    }
  }
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(SECRET_ENV_PREFIX) && key.length > SECRET_ENV_PREFIX.length && value !== undefined) {
      secrets.set(key.slice(SECRET_ENV_PREFIX.length), value)
    }
  }
  for (const [name, value] of parsePairs(options.secrets, "--secret")) secrets.set(name, value)
  return secrets
}

export interface CliRepositories {
  readonly workspaces: WorkspaceRepository
  readonly workflows: WorkflowRepository
  readonly runs: RunRepository
  readonly environments: EnvironmentRepository
  readonly collections: CollectionRepository
  readonly presets: NodePresetRepository
  readonly projectRuns: ProjectRunRepository
}

type CliTarget = { readonly kind: "workflow"; readonly workflowId: string } | { readonly kind: "project"; readonly projectId: string }

/** What is imported to run: the targets in run order, and what a repository run says on stderr before it starts. */
interface CliImport {
  readonly targets: readonly CliTarget[]
  /** Set when a repository's projects are run as one report, under the workspace's name. */
  readonly title?: string
  readonly notes: readonly string[]
}

async function execute(options: CliOptions, secrets: ReadonlyMap<string, string>, io: CliIo, mask: SecretMasker, program: CliProgram): Promise<number> {
  // A directory is a workspace repository, read as files; anything else is one JSON file.
  const repository = isDirectory(options.file) ? await readRepository(options.file) : undefined
  const bundle = repository === undefined ? readJson(options.file) : undefined
  const rows = readIterationRows(options)
  // Read first: a wrong value must stop the run before anything is sent.
  const testsFolder = repository === undefined ? path.dirname(options.file) : options.file
  const checkedOut = await readCheckedOutCommit(testsFolder)
  const origin = readRunOrigin(io.env, checkedOut, options.shard)
  const envFileVariables = options.envFile === undefined ? {} : readKeyValueFile(options.envFile, "--env-file")
  // A Postman environment is the collection's own environment, converted with it, not overrides.
  const postmanEnvironment = isPostmanCollection(bundle) && isPostmanEnvironment(envFileVariables) ? envFileVariables : undefined
  const database = initDatabase({ databasePath: ":memory:" })
  let scheduler: RunScheduler | undefined
  let http: CliHttp | undefined
  let artifacts: ArtifactFiles | undefined
  try {
    const repos: CliRepositories = {
      workspaces: new WorkspaceRepository(database.kvStore),
      workflows: new WorkflowRepository(database.kvStore),
      runs: new RunRepository(database.kvStore, () => KEEP_EVERY_RUN),
      environments: new EnvironmentRepository(database.kvStore),
      collections: new CollectionRepository(database.kvStore),
      presets: new NodePresetRepository(database.kvStore),
      projectRuns: new ProjectRunRepository(database.kvStore),
    }
    const where = repository === undefined ? "the file" : "the repository"
    const workspaceId = createWorkspace(repos.workspaces, repository)
    const imported = repository === undefined
      ? await importFile(bundle, postmanEnvironment, options, workspaceId, repos)
      : importRepository(repository, options, rows !== undefined, workspaceId, repos, program.output)
    for (const note of imported.notes) io.stderr.write(logText`${program.name}: ${mask(note)}\n`)
    const { targets } = imported

    // -------- Environment --------
    // `--env` runs everything against that environment. Without it each
    // workflow runs against its own saved one, as in the app (leaving the
    // environment unset tells the scheduler to use the workflow's). `--env-file`
    // and `--var` are layered on whichever environments will be used.
    const available = repos.environments.listByWorkspace(workspaceId).items
    const environmentId = options.env === undefined ? undefined : pickEnvironment(available, options.env, where)
    const overrides = {
      ...(postmanEnvironment === undefined ? envFileVariables : {}),
      ...Object.fromEntries(parsePairs(options.vars, "--var")),
    }
    const overridesEnvironmentId = layerOverrides(overrides, available, environmentId, workspaceId, repos)

    // -------- Inputs: refuse to start a run that would send a placeholder --------
    await checkBeforeRun(targets, options.env === undefined, where, workspaceId, environmentId, secrets, repos)
    const mayRead = await fileRule(options, repository !== undefined)
    await checkFiles(targets, mayRead, workspaceId, repos)
    if (options.bail) stopProjectsAtFirstFailure(targets, repos.collections)
    warnLeftOutSteps(targets, workspaceId, repos, io)

    // -------- Run --------
    const network = networkConfig(options, secrets, io.env, io.cwd)
    http = new CliHttp(
      options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
      network,
    )
    const browsers = new Map<string, { readonly name: string; readonly version: string }>()
    const browserLaunch: BrowserLaunchSettings = {
      ...cliBrowserLaunch(options, network),
      ownSignals: io.stop !== undefined,
      onLaunch: ({ name, version }) => browsers.set(`${name} ${version}`, { name, version }),
    }
    if (options.evidenceDir !== undefined) artifacts = new ArtifactFiles()
    // Check load mode after network settings, as in a run without an output.
    const load = options.concurrency === undefined ? undefined : planLoad(options, imported)
    if (load !== undefined && program.output !== undefined) {
      assertLoadable(load.rows, load, () => hasBrowserSteps(load.workflowId, workspaceId, repos.workflows))
    }
    const output = await program.output?.prepare({
      options,
      io,
      origin,
      ci: readCi(io.env),
      checkedOut,
      workflows: repos.workflows.listIdentities(workspaceId),
      usesBrowser: load === undefined && runsBrowserSteps(rootWorkflowIds(targets, workspaceId, repos), workspaceId, repos.workflows),
    })
    const clock = new WallClockProvider()
    const rng = new CryptoRandomProvider()
    const snapshots = new FileSnapshotStore(options.snapshotsPath)
    // Only --evidence-dir and an output read the screenshots back, and only an output the footage.
    const keepsPictures = output?.pictures === true
    if (keepsPictures) artifacts ??= new ArtifactFiles()
    const evidenceFiles = artifacts
    const runScheduler = new RunScheduler({
      runs: repos.runs,
      workflows: repos.workflows,
      environments: repos.environments,
      http,
      functions: new DynamicFunctions(clock, rng),
      clock,
      rng,
      allowFiles: async ({ files }) => files.every(mayRead),
      // One OAuth 2.0 token cache per invocation: iterations reuse a client-credentials token.
      oauthTokens: new Map(),
      ...(options.contract !== undefined ? { contract: options.contract } : {}),
      snapshots,
      ...(options.updateSnapshots ? { updateSnapshots: true } : {}),
      ...(evidenceFiles === undefined ? {} : { saveArtifact: (artifact) => evidenceFiles.save(artifact) }),
      // A picture cannot be masked afterwards, so every secret counts, also one no workflow reads.
      ...(output === undefined ? {} : { hiddenOnPages: [...secrets.values()] }),
      ...(keepsPictures ? { keepFootage: () => true } : {}),
      ...(evidenceFiles === undefined ? {} : { onFootageSkipped: (...skip) => evidenceFiles.skip(...skip) }),
      browser: () => browserLaunch,
      ...(io.stop === undefined ? {} : { stop: io.stop }),
      resolveSecret: async (name) => {
        const plaintext = secrets.get(name)
        return plaintext === undefined ? { plaintext: null, scopeType: null } : { plaintext, scopeType: "workspace" }
      },
    })
    scheduler = runScheduler
    const runTarget = (target: CliTarget, data?: IterationRow): Promise<SingleReportInput> =>
      runOnce(runScheduler, target, workspaceId, environmentId, repos, data)
    const planOf = (input: ReportInput): PlannedWorkflow[] => planWorkflows(input, {
      workspaceId,
      projectIds: new Set(targets.flatMap((target) => (target.kind === "project" ? [target.projectId] : []))),
      workflowId: targets.find((target) => target.kind === "workflow")?.workflowId,
      bail: options.bail,
    }, repos)
    // What a report is made from keeps its field names, fixed words and ids: the reporters read it.
    let ids: ReadonlySet<string> | undefined
    // Asked for once the runs are over, and read once: the evidence writer masks run by run.
    const knownIds = (): ReadonlySet<string> => new Set([
      ...repos.workflows.listByWorkspace(workspaceId, true).items.flatMap((workflow) => [workflow.workflowId, ...workflow.nodes.map((node) => node.nodeId)]),
      // Without their results: all of them at once are too much for the memory.
      ...repos.runs.listRunSummaries(workspaceId, {}, undefined, 1_000_000_000).items.map((run) => run.runId),
    ])
    const own = <T>(value: T, shape: Parameters<typeof maskOwn>[2]): T => maskOwn({ mask, ids: (ids ??= knownIds()) }, value, shape)
    const frameOf = (plan: readonly PlannedWorkflow[]): ReportFrame => own<ReportFrame>({
      origin,
      notRun: workflowsNotRun(plan, repos.collections),
      ranWith: [`${program.title ?? program.name} ${program.version}`, `Node.js ${process.versions.node}`, `${os.type()} ${os.release()} ${os.arch()}`, ...browsers.keys()],
    }, ReportFrameShape)
    /** Writes the reports, then the output: a report that cannot be written does not cost the output. */
    const finish = async (input: ReportInput, plan: readonly PlannedWorkflow[], passed: boolean, report: () => void): Promise<number> => {
      try {
        report()
      } finally {
        if (output !== undefined) {
          await writeOutput(output, program.name, io, {
            input,
            plan,
            passed,
            workspaceId,
            repository,
            file: bundle,
            rows: rows?.length ?? 0,
            environment: available.find((environment) => environment.environmentId === environmentId),
            overriddenVariables: Object.keys(overrides),
            ownEnvironmentId: overridesEnvironmentId,
            repositories: repos,
            pictures: evidenceFiles,
            browsers: [...browsers.values()],
            secrets: [...secrets.values()],
            mask,
          })
        }
      }
      return passed ? EXIT_PASSED : EXIT_FAILED
    }
    if (load !== undefined) {
      const input = await runLoad(runScheduler, options, load, workspaceId, environmentId, repos)
      const plan = planOf(input)
      return await finish(input, plan, input.loadRun.status === "completed", () => writeReports(own<ReportInput>(input, ReportInputShape), options, io, frameOf(plan)))
    }
    const { input, passed } = imported.title === undefined
      ? await runIterations((data) => runTarget(targets[0]!, data), rows, options.bail)
      : await runProjects(imported.title, targets, runTarget, options.bail)

    // -------- Report --------
    const plan = planOf(input)
    return await finish(input, plan, passed, () => {
      // Mask the report's input, not its output: node labels and names can hold
      // a secret the run never masked, and the formats escape `<SECRET>` only if
      // it is there before they are built.
      const masked = own(input, ReportInputShape)
      const evidence =
        options.evidenceDir === undefined || evidenceFiles === undefined
          ? undefined
          : writeEvidence(options.evidenceDir, masked, {
              artifact: (id) => evidenceFiles.get(id),
              // Masked like the report input: a called workflow's name and labels reach the reports as step names.
              loadRun: (runId) => own(repos.runs.getById(runId), StoredRunShape),
              loadWorkflow: (workflowId) => own(repos.workflows.getById(workflowId), WorkflowSchema),
            })
      writeReports(masked, options, io, frameOf(plan), evidence)
      if (evidence !== undefined && evidence.missingScreenshots > 0) {
        io.stderr.write(logText`${program.name}: browser steps without a screenshot in --evidence-dir: ${evidence.missingScreenshots}\n`)
      }
    })
  } finally {
    await scheduler?.shutdown(0)
    await http?.close()
    database.close()
    artifacts?.remove()
  }
}

/** The tests have run by now: an output that cannot be written does not change how they ended. */
async function writeOutput(output: PreparedOutput, name: string, io: CliIo, run: FinishedRun): Promise<void> {
  try {
    await output.write(run)
  } catch (error) {
    io.stderr.write(logText`${name}: the run was not written: ${run.mask(errorMessage(error))}\n`)
  }
}

/** `--shard 2/4`: part 2 of 4. */
function parseShard(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const [, index, total] = /^([1-9]\d{0,3})\/([1-9]\d{0,3})$/.exec(value) ?? []
  if (index === undefined || Number(index) > Number(total)) throw new UsageError("--shard must be <i>/<n>, such as 2/4, with i from 1 to n")
  return value
}

/** The data rows a load run cycles through: all of `--iteration-data` (never cut to `--iteration-count`), else one empty row. */
function dataRows(options: CliOptions): IterationRow[] {
  return readIterationRows({ ...options, iterationCount: undefined }) ?? [{}]
}

interface LoadPlan {
  readonly workflowId: string
  readonly rows: readonly IterationRow[]
  readonly iterations: number
  readonly concurrency: number
}

/** The workflow a load run repeats, and how often; throws for what cannot run as one. */
function planLoad(options: CliOptions, { title, targets }: CliImport): LoadPlan {
  const target = targets[0]!
  if (title !== undefined || targets.length !== 1 || target.kind !== "workflow") {
    throw new UsageError("load mode runs one workflow: pick it with --workflow <name|id>")
  }
  const rows = dataRows(options)
  const iterations = options.iterationCount ?? (options.iterationData === undefined ? undefined : rows.length) ?? (options.durationMs === undefined ? undefined : MAX_LOAD_ITERATIONS)
  if (iterations === undefined) throw new UsageError("load mode needs --iteration-count, --iteration-data or --duration to know how long to run")
  return { workflowId: target.workflowId, rows, iterations, concurrency: options.concurrency! }
}

/** One load run of the workflow, as a report input. The thresholds decide the status. */
async function runLoad(
  scheduler: RunScheduler,
  options: CliOptions,
  { workflowId, rows, iterations, concurrency }: LoadPlan,
  workspaceId: string,
  environmentId: string | undefined,
  { workflows }: CliRepositories,
): Promise<Extract<ReportInput, { kind: "load" }>> {
  const workflow = workflows.getById(workflowId)!
  const nodeInfo = new Map(workflow.nodes.map((node) => [node.nodeId, { label: node.label || node.nodeId, type: node.type }]))
  const startedAt = new Date().toISOString()
  const handle = startLoadRun(
    scheduler,
    { workspaceId, workflowId, ...(environmentId === undefined ? {} : { selectedEnvironmentId: environmentId }) },
    rows,
    { iterations, concurrency, ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }), ...(options.rampUpMs === undefined ? {} : { rampUpMs: options.rampUpMs }) },
    options.thresholds,
    nodeInfo,
  )
  const result = await handle.done
  const settings = {
    concurrency,
    durationMs: options.durationMs ?? null,
    rampUpMs: options.rampUpMs ?? null,
    thresholds: options.thresholds.map((threshold) => formatThreshold(threshold)),
  }
  return { kind: "load", title: workflow.name, loadRun: buildLoadRun({ workspaceId, workflowId, loadRunId: generateId() }, settings, startedAt, result) }
}

/** The workspace the run imports into. A repository keeps its own id: the importer refuses a snapshot for any other. */
function createWorkspace(workspaces: WorkspaceRepository, repository: WorkspaceSnapshot | undefined): string {
  if (repository === undefined) return workspaces.create({ name: "APIWeave CLI", slug: "apiweave-cli" }).workspaceId
  const { workspaceId, name } = repository.workspace
  return workspaces.create({ workspaceId, name, slug: nameSlug(name) }).workspaceId
}

/** `--bail` inside a project: no workflow row continues past a failure. */
function stopProjectsAtFirstFailure(targets: readonly CliTarget[], collections: CollectionRepository): void {
  for (const target of targets) {
    if (target.kind !== "project") continue
    const project = collections.getById(target.projectId)!
    collections.update(target.projectId, { workflowOrder: project.workflowOrder.map((item) => ({ ...item, continueOnFail: false })) })
  }
}

/** A workspace repository's files, parsed. The folder must hold `.apiweave/format.json`; a ValidationError names any file that is wrong. */
async function readRepository(directory: string): Promise<WorkspaceSnapshot> {
  const files = await readWorkspaceTree(directory)
  if (!files.has(".apiweave/format.json")) {
    throw new UsageError(`${directory} is not an APIWeave workspace repository: .apiweave/format.json is missing`)
  }
  return parseWorkspace(files)
}

/** Loads the file through the app's own importers: a project to run, or one workflow of it, or a single workflow export. */
async function importFile(
  bundle: unknown,
  postmanEnvironment: Record<string, JsonValue> | undefined,
  options: CliOptions,
  workspaceId: string,
  { workspaces, workflows, environments, collections }: CliRepositories,
): Promise<CliImport> {
  if (options.project !== undefined) throw new UsageError("--project picks a project of a workspace repository; this file is not one")
  const scopeResolver = new ScopeResolver({
    workspaceExists: (id) => workspaces.getById(id) !== undefined,
    environmentExists: (id) => environments.getById(id) !== undefined,
  })
  if (isPostmanCollection(bundle) || (isRecord(bundle) && bundle["type"] === "aweproject")) {
    const postman = isPostmanCollection(bundle) ? convertPostmanCollection(bundle, { workspaceId, environment: postmanEnvironment }) : undefined
    const projectBundle = postman?.bundle ?? bundle as unknown as ProjectBundle
    const left = postman?.preview.references?.map((item) => item.reference).join(", ")
    const { projectId } = await new ProjectExportService(collections, workflows, environments, scopeResolver).importProject(workspaceId, projectBundle)
    return {
      notes: left === undefined ? [] : [`Not taken over from the collection: ${left}`],
      targets: [options.workflow === undefined
        ? { kind: "project", projectId }
        : { kind: "workflow", workflowId: pickWorkflow(workflows.listByCollection(workspaceId, projectId).items, projectBundle, options.workflow) }],
    }
  }
  if (isRecord(bundle) && isRecord(bundle["workflow"])) {
    if (options.workflow !== undefined) throw new UsageError("--workflow picks a workflow in a project bundle; this file is a single workflow")
    const { workflowId } = await new ImportService(workflows, environments, collections, scopeResolver)
      .importWorkflow(workspaceId, WorkflowBundleSchema.parse(bundle), true, false)
    return { notes: [], targets: [{ kind: "workflow", workflowId }] }
  }
  throw new UsageError(`${options.file} is not an APIWeave workspace repository, workflow export, .aweproject project bundle or Postman collection`)
}

/**
 * A repository imported with the app's own importer, ids kept, and what to
 * run from it: `--workflow` one workflow (of the `--project`, else of the whole
 * repository), `--project` one project, otherwise every project that has an
 * enabled workflow, in the repository's order (a project without one is skipped
 * with a note). Data-driven runs are one project's.
 */
function importRepository(
  snapshot: WorkspaceSnapshot,
  options: CliOptions,
  iterating: boolean,
  workspaceId: string,
  { workspaces, workflows, environments, collections, presets }: CliRepositories,
  output: RunOutput | undefined,
): CliImport {
  const warnings = new WorkspaceRepoImporter(workspaces, collections, workflows, environments, presets).apply(workspaceId, snapshot)
  const notes = warnings.map((warning) => `warning: ${warning}`)
  const project = options.project === undefined
    ? undefined
    : pickOne(snapshot.projects, (candidate) => candidate.projectId, options.project, "project", "the repository")
  if (options.workflow !== undefined) {
    const candidates = snapshot.workflows.filter((workflow) => project === undefined || workflow.projectId === project.projectId)
    const where = project === undefined ? "the repository" : `project '${project.name}'`
    const workflow = pickOne(candidates, (candidate) => candidate.workflowId, options.workflow, "workflow", where)
    return { notes, targets: [{ kind: "workflow", workflowId: workflow.workflowId }] }
  }
  const chosen = project === undefined ? snapshot.projects : [project]
  const workflowsToRun = ({ projectId }: WorkspaceSnapshot["projects"][number]): number =>
    planProjectRun(collections.getById(projectId)!, workflows.listByCollection(workspaceId, projectId).items).length
  const runnable = chosen.filter((candidate) => workflowsToRun(candidate) > 0)
  notes.push(...chosen.filter((candidate) => !runnable.includes(candidate)).map((candidate) => `skipped project '${candidate.name}': it has no enabled workflows`))
  requireRunnable(runnable, project, iterating)
  const asTargets = (projects: typeof runnable): CliTarget[] => projects.map(({ projectId }) => ({ kind: "project", projectId }))
  if (project !== undefined || iterating) return { notes, targets: asTargets(runnable) }
  const picked = output?.pickProjects?.(options, runnable.map((candidate) => ({ projectId: candidate.projectId, workflows: workflowsToRun(candidate) })))
  const running = picked === undefined ? runnable : runnable.filter(({ projectId }) => picked.has(projectId))
  if (running.length < runnable.length) notes.push(`runs ${running.length} of the ${runnable.length} projects`)
  return { notes, targets: asTargets(running), title: snapshot.workspace.name }
}

/** A project run needs a project with work in it, and a data-driven one needs exactly one. */
function requireRunnable(runnable: readonly unknown[], picked: { readonly name: string } | undefined, iterating: boolean): void {
  if (runnable.length === 0) {
    throw new UsageError(picked === undefined ? "no project of the repository has an enabled workflow to run" : `project '${picked.name}' has no enabled workflows to run`)
  }
  if (iterating && runnable.length > 1) {
    throw new UsageError(`--iteration-data and --iteration-count run one project, and this repository has ${runnable.length} to run: pick one with --project <name|id>`)
  }
}

/** The one record of `items` that `wanted` names, by id or else by name; anything else is a usage error listing what is there. */
function pickOne<T extends { readonly name: string }>(items: readonly T[], idOf: (item: T) => string, wanted: string, kind: string, where: string): T {
  const byId = items.find((item) => idOf(item) === wanted)
  if (byId !== undefined) return byId
  const named = items.filter((item) => item.name === wanted)
  if (named.length === 1) return named[0]!
  const known = items.map((item) => `${item.name} (${idOf(item)})`).join(", ") || "none"
  throw new UsageError(`${kind} '${wanted}' is ${named.length === 0 ? "not in" : "ambiguous in"} ${where} (${kind}s: ${known})`)
}

/** `--env`, by name: exactly one environment of the repository or file (`where`) must have it. */
function pickEnvironment(available: readonly Environment[], wanted: string, where: string): string {
  const matches = available.filter((environment) => environment.name === wanted)
  if (matches.length !== 1) {
    const names = available.map((environment) => environment.name).join(", ") || "none"
    throw new UsageError(`environment '${wanted}' is ${matches.length === 0 ? "not in" : "ambiguous in"} ${where} (environments: ${names})`)
  }
  return matches[0]!.environmentId
}

/** `--env-file` and `--var` on the environment that will be used, or on every one when `--env` is not given. Returns the environment made for workflows that have none. */
function layerOverrides(
  overrides: Record<string, JsonValue>,
  available: readonly Environment[],
  environmentId: string | undefined,
  workspaceId: string,
  { workflows, environments }: CliRepositories,
): string | undefined {
  if (Object.keys(overrides).length === 0) return undefined
  for (const environment of available) {
    if (environmentId === undefined || environment.environmentId === environmentId) {
      environments.update(environment.environmentId, { variables: { ...environment.variables, ...overrides } })
    }
  }
  if (environmentId !== undefined) return undefined
  // A workflow saved without an environment gets one holding just the overrides.
  let cliEnvironmentId: string | undefined
  for (const workflow of workflows.listByWorkspace(workspaceId, true).items) {
    if (workflow.selectedEnvironmentId !== null) continue
    cliEnvironmentId ??= environments.create({ workspaceId, name: "CLI", variables: overrides }).environmentId
    workflows.update(workflow.workflowId, { selectedEnvironmentId: cliEnvironmentId })
  }
  return cliEnvironmentId
}

/**
 * Everything that is a configuration error rather than a failed test, found
 * before anything is sent: the environments the run needs, and every value it
 * would read that has none. It is the check the app makes, with this run's
 * sources — environments from the imported workspace, secrets from the process
 * environment and the flags.
 */
async function checkBeforeRun(
  targets: readonly CliTarget[],
  savedEnvironments: boolean,
  where: string,
  workspaceId: string,
  environmentId: string | undefined,
  secrets: ReadonlyMap<string, string>,
  repos: CliRepositories,
): Promise<void> {
  const roots = rootWorkflowIds(targets, workspaceId, repos)
  if (savedEnvironments) requireSavedEnvironments(roots, where, repos)
  const checker = new RunInputChecker({
    workflows: repos.workflows,
    environments: repos.environments,
    // A file carries secrets by name only: the CLI's are the workspace's,
    // resolved the way the scheduler resolves them.
    secretState: async (name) => {
      const plaintext = secrets.get(name)
      return secretStateOf(plaintext === undefined ? { plaintext: null, scopeType: null } : { plaintext, scopeType: "workspace" })
    },
  })
  const checks = await Promise.all([...new Set(roots)].map((workflowId) => checker.check(workspaceId, workflowId, environmentId)))
  const lacking = checks.filter((check) => check.missing.length > 0)
  if (lacking.length === 0) return
  const missing = lacking.flatMap((check) => check.missing)
  const secretsMissing = [...new Set(missing.flatMap((item) => (item.kind === "secret" ? [item.name] : [])))]
  const fix = [
    missing.some((item) => item.kind === "env") ? "Set environment variables in the environment, or pass --var NAME=value or --env-file." : "",
    secretsMissing.length === 0
      ? ""
      : `Set ${secretsMissing.map((name) => SECRET_ENV_PREFIX + name).join(", ")}, or pass --secret NAME=value or --secrets-file.`,
  ].filter((sentence) => sentence !== "")
  const summary = missingRunInputsSummary({ target: { kind: "workflow", name: lacking[0]!.workflowName }, checks: lacking })
  throw new UsageError(fix.length === 0 ? summary : `${summary} ${fix.join(" ")}`)
}

async function fileRule(options: CliOptions, isRepository: boolean): Promise<(real: string) => boolean> {
  try {
    return await testFiles(options.file, isRepository, options.allowedFiles)
  } catch (error) {
    throw new UsageError(`--allow-file: ${errorMessage(error)}`)
  }
}

/** Refuses a run that would send a file the tests may not read. One that is not there fails its step, as before. */
async function checkFiles(targets: readonly CliTarget[], mayRead: (real: string) => boolean, workspaceId: string, repos: CliRepositories): Promise<void> {
  const refused = new Map<string, string>()
  for (const workflowId of new Set(rootWorkflowIds(targets, workspaceId, repos))) {
    const workflow = repos.workflows.getByIdInWorkspace(workflowId, workspaceId)
    if (workflow === undefined) continue
    for (const { name, nodes } of reachableWorkflows(repos.workflows, workflowId, workflow, workspaceId).workflows.values()) {
      for (const file of filesSentBy(nodes)) {
        const real = await realFile(file).catch(() => undefined)
        if (real === undefined || mayRead(real)) continue
        // Where the path leads, not what the workflow wrote: the option is meant to be copied into a shell.
        const option = `--allow-file ${shellQuoted(path.isAbsolute(file) ? real : path.relative(process.cwd(), real))}`
        refused.set(`  workflow ${JSON.stringify(name)} sends ${JSON.stringify(file)}`, isInGitFolder(real) ? "" : option)
      }
    }
  }
  if (refused.size === 0) return
  const options = [...new Set(refused.values())].filter(Boolean).join(" ")
  const inGit = [...refused.values()].includes("")
  const advice = inGit ? "Files inside a git folder are never sent. If you trust these tests with the others" : "If you trust these tests with them"
  throw new UsageError(
    `Run not started, and nothing was sent. These files are outside the tests' own folder and git checkout, or in a git folder:\n${[...refused.keys()].join("\n")}\n` +
      (options ? `${advice}, add:\n  ${options}` : "Files inside a git folder are never sent."),
  )
}

function shellQuoted(text: string): string {
  if (/^[\w@%+=:,./-]+$/.test(text)) return text
  return process.platform === "win32" ? `"${text}"` : `'${text.replaceAll("'", String.raw`'\''`)}'`
}

/** The workflows a run starts: the targets themselves, and the enabled members of a project target in its order. */
function rootWorkflowIds(targets: readonly CliTarget[], workspaceId: string, { workflows, collections }: CliRepositories): string[] {
  return targets.flatMap((target) =>
    target.kind === "workflow" ? [target.workflowId] : projectWorkflowIds(target.projectId, workspaceId, collections, workflows))
}

/**
 * Without `--env` each workflow runs against the environment it was saved with.
 * One saved with an environment that is not here (a user-scoped one is never
 * in a repository) cannot run, and that is a configuration error, not a test
 * that failed.
 */
function requireSavedEnvironments(roots: readonly string[], where: string, { workflows, environments }: CliRepositories): void {
  for (const workflowId of new Set(roots)) {
    const workflow = workflows.getById(workflowId)
    const environmentId = workflow?.selectedEnvironmentId
    if (workflow === undefined || environmentId == null || environments.getById(environmentId) !== undefined) continue
    throw new UsageError(
      `workflow '${workflow.name}' is saved with environment '${environmentId}', which is not in ${where}. ` +
        "Pass --env <name> to run it against one that is.",
    )
  }
}

/** The workflows a run's targets will execute, in target order. */
function targetWorkflowIds(
  targets: readonly CliTarget[],
  workspaceId: string,
  { workflows, collections }: CliRepositories,
): Set<string> {
  const ids = new Set<string>()
  for (const target of targets) {
    if (target.kind === "workflow") {
      ids.add(target.workflowId)
      continue
    }
    const project = collections.getById(target.projectId)
    if (project === undefined) continue
    const members = workflows.listByCollection(workspaceId, target.projectId).items
    for (const item of planProjectRun(project, members)) ids.add(item.workflowId)
  }
  return ids
}

function leftOutWarning(workflow: Workflow): LogText | null {
  const graph = {
    workflowId: workflow.workflowId,
    name: workflow.name,
    ...(workflow.browser === undefined ? {} : { browser: workflow.browser }),
    nodes: workflow.nodes,
    edges: workflow.edges,
    variables: workflow.variables,
  }
  const { leftOut } = leftOutSteps(analyzeWorkflowGraph(graph), workflow.nodes)
  if (leftOut.length === 0) return null
  const count = leftOut.length
  const verb = count === 1 ? "step is not connected and does not run" : "steps are not connected and do not run"
  const labels = leftOut.map((step) => step.label).join(", ")
  return logText`Warning: ${workflow.name}: ${count} ${verb}: ${labels}\n`
}

/** One stderr line per workflow whose run will skip steps left out of Start. */
function warnLeftOutSteps(
  targets: readonly CliTarget[],
  workspaceId: string,
  repos: CliRepositories,
  io: CliIo,
): void {
  for (const workflowId of targetWorkflowIds(targets, workspaceId, repos)) {
    const workflow = repos.workflows.getById(workflowId)
    if (workflow === undefined) continue
    const warning = leftOutWarning(workflow)
    if (warning !== null) io.stderr.write(warning)
  }
}

/** One run of the target: a workflow run, or a project run. `data` is the iteration's row. */
async function runOnce(
  scheduler: RunScheduler,
  target: CliTarget,
  workspaceId: string,
  environmentId: string | undefined,
  { workflows, runs, environments, collections, projectRuns }: CliRepositories,
  data?: IterationRow,
): Promise<SingleReportInput> {
  const withData = data === undefined ? {} : { data }
  if (target.kind === "workflow") {
    const runId = scheduler.enqueue({ workspaceId, workflowId: target.workflowId, ...(environmentId === undefined ? {} : { selectedEnvironmentId: environmentId }), ...withData })
    await scheduler.whenFinished(runId)
    // Always the persisted run: secrets are masked when a run is stored.
    const run = runs.getById(runId)!
    return { kind: "run", run, workflow: workflows.getById(run.workflowId) ?? null }
  }
  const projectRun = await new ProjectRunner({ projectRuns, collections, workflows, environments, runs, scheduler })
    .start({ workspaceId, projectId: target.projectId, ...(environmentId === undefined ? {} : { environmentId }), ...withData }).done
  const itemRuns = projectRun.items.flatMap((item) => (item.runId === null ? [] : [runs.getById(item.runId)])).filter((run) => run !== undefined)
  const itemWorkflows = [...new Set(projectRun.items.map((item) => item.workflowId))]
    .map((workflowId) => workflows.getById(workflowId))
    .filter((workflow) => workflow !== undefined)
  return { kind: "project", projectName: collections.getById(projectRun.projectId)!.name, projectRun, runs: itemRuns, workflows: itemWorkflows }
}

/** A single run, or one per iteration row. */
async function runIterations(
  run: (data?: IterationRow) => Promise<SingleReportInput>,
  rows: readonly IterationRow[] | undefined,
  bail: boolean,
): Promise<{ readonly input: ReportInput; readonly passed: boolean }> {
  if (rows === undefined) {
    const input = await run()
    return { input, passed: statusOf(input) === "completed" }
  }
  const iterations = await runInSequence(rows, run, bail)
  const first = iterations[0]!
  const title = first.kind === "run" ? first.workflow?.name ?? first.run.workflowId : first.projectName
  return { input: { kind: "iterations", title, iterations }, passed: iterations.every((one) => statusOf(one) === "completed") }
}

/** A repository's projects, one after another, as one report under the workspace's name. */
async function runProjects(
  title: string,
  targets: readonly CliTarget[],
  run: (target: CliTarget) => Promise<SingleReportInput>,
  bail: boolean,
): Promise<{ readonly input: ReportInput; readonly passed: boolean }> {
  const projects = await runInSequence(targets, run, bail)
  return { input: { kind: "projects", title, projects }, passed: projects.every((one) => statusOf(one) === "completed") }
}

/** One run after another; a cancelled or interrupted one stops the rest, and a failed one only with --bail. */
async function runInSequence<T>(items: readonly T[], run: (item: T) => Promise<SingleReportInput>, bail: boolean): Promise<SingleReportInput[]> {
  const done: SingleReportInput[] = []
  for (const item of items) {
    const one = await run(item)
    done.push(one)
    const status = statusOf(one)
    if (status === "cancelled" || status === "interrupted" || (bail && status !== "completed")) break
  }
  return done
}

function statusOf(one: SingleReportInput): string {
  return one.kind === "run" ? one.run.status : one.projectRun.status
}

/** The reports asked for; evidence files are named relative to the HTML file's folder in HTML, and to the working directory elsewhere. */
function writeReports(masked: ReportInput, options: CliOptions, io: CliIo, frame: ReportFrame, evidence?: WrittenEvidence): void {
  const color = io.stdout.isTTY === true && io.env["NO_COLOR"] === undefined
  const fromCwd = evidence?.relativeTo(io.cwd)
  if (options.reporters.has("cli")) io.stdout.write(buildConsoleReport(masked, color, fromCwd))
  for (const [format, filePath] of [["junit", options.junitPath], ["html", options.htmlPath]] as const) {
    if (!options.reporters.has(format)) continue
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, buildReport(format, masked, format === "html" ? evidence?.relativeTo(path.dirname(filePath)) : fromCwd, frame), "utf8")
    if (options.reporters.has("cli")) io.stdout.write(logText`${format === "junit" ? "JUnit" : "HTML"} report: ${filePath}\n`)
  }
}

/**
 * How browser steps start their browser: `--browser`, `--headed`, and the
 * network flags that apply to a page — the proxy and the client certificates
 * (`--proxy`, `--client-cert`), and `--insecure`. Trusted CAs do not reach the
 * browser: Playwright offers no way to trust one besides accepting every
 * certificate, which is what `--insecure` does.
 */
function cliBrowserLaunch(options: CliOptions, network: NetworkConfig): BrowserLaunchSettings {
  return {
    headless: !options.headed,
    ...(options.browser === undefined ? {} : { channel: options.browser }),
    ...browserNetwork(network),
    ...(options.insecure ? { ignoreHttpsErrors: true } : {}),
  }
}

/** `--timeout-request` applies to every request, over each node's own setting. `--insecure` is in the network config, so WebSocket and gRPC honour it too. */
class CliHttp extends SafeHttp {
  public constructor(private readonly overrides: SafeFetchOptions, network: NetworkConfig) {
    super({ network })
  }

  public override safeFetch(url: string, init?: SafeRequestInit, opts: SafeFetchOptions = {}): Promise<Response> {
    return super.safeFetch(url, init, { ...opts, ...this.overrides })
  }
}

/** `--iteration-data` rows, cut to `--iteration-count`; `--iteration-count` alone is that many empty rows. Undefined: a single run. */
function readIterationRows(options: CliOptions): IterationRow[] | undefined {
  if (options.iterationData === undefined) {
    return options.iterationCount === undefined ? undefined : Array.from({ length: options.iterationCount }, () => ({}))
  }
  let text: string
  try {
    if (fs.statSync(options.iterationData).size > MAX_ITERATION_DATA_BYTES) {
      throw new UsageError(`--iteration-data: ${options.iterationData} is larger than ${MAX_ITERATION_DATA_BYTES / 1024 / 1024} MB`)
    }
    text = fs.readFileSync(options.iterationData, "utf8")
  } catch (error) {
    if (error instanceof UsageError) throw error
    throw new UsageError(`--iteration-data: cannot read ${options.iterationData}: ${errorMessage(error)}`)
  }
  let rows: IterationRow[]
  try {
    rows = parseIterationData(text, options.iterationData)
  } catch (error) {
    throw new UsageError(`--iteration-data: ${errorMessage(error)}`)
  }
  return options.iterationCount === undefined ? rows : rows.slice(0, options.iterationCount)
}

/** A project bundle's workflow by name, or by its id in the bundle (ids are new once imported). */
function pickWorkflow(imported: readonly Workflow[], bundle: ProjectBundle, wanted: string): string {
  const name = bundle.workflows.find((workflow) => workflow.workflowId === wanted)?.name ?? wanted
  const matches = imported.filter((workflow) => workflow.name === name)
  if (matches.length === 1) return matches[0]!.workflowId
  const names = imported.map((workflow) => workflow.name).join(", ")
  throw new UsageError(`workflow '${wanted}' is ${matches.length === 0 ? "not in" : "ambiguous in"} the project (workflows: ${names})`)
}

/** Whether the workflow, or one it calls, has browser steps, connected or not: what a load run is refused for. */
function hasBrowserSteps(workflowId: string, workspaceId: string, workflows: WorkflowRepository): boolean {
  return reachableWorkflows(workflows, workflowId, workflows.getById(workflowId)!, workspaceId).nodes.some((node) => node.type === "browser")
}

/** Only follow calls reachable from Start. The set visits each workflow once, even in a cycle. */
function runsBrowserSteps(roots: readonly string[], workspaceId: string, workflows: WorkflowRepository): boolean {
  const reachable = new Set(roots)
  for (const id of reachable) {
    const workflow = workflows.getByIdInWorkspace(id, workspaceId)
    const start = workflow?.nodes.find((node) => node.type === "start")
    if (workflow === undefined || start === undefined) continue
    const steps = downstreamOf(workflow.edges, [start.nodeId])
    for (const node of workflow.nodes.filter((candidate) => steps.has(candidate.nodeId))) {
      if (node.type === "browser") return true
      if (node.type === "workflow" && node.config?.targetWorkflowId != null) reachable.add(node.config.targetWorkflowId)
    }
  }
  return false
}

function projectWorkflowIds(projectId: string, workspaceId: string, collections: CollectionRepository, workflows: WorkflowRepository): string[] {
  const members = workflows.listByCollection(workspaceId, projectId).items
  return planProjectRun(collections.getById(projectId)!, members).map((item) => item.workflowId)
}

function isDirectory(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isDirectory()
  } catch {
    return false
  }
}

function readJson(filePath: string): unknown {
  let text: string
  try {
    text = fs.readFileSync(filePath, "utf8")
  } catch (error) {
    throw new UsageError(`cannot read ${filePath}: ${errorMessage(error)}`)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new UsageError(`${filePath} is not valid JSON: ${errorMessage(error)}`)
  }
}

/** A JSON object, or dotenv lines (`KEY=value`) when the file does not start with `{`. */
function readKeyValueFile(filePath: string, flag: string): Record<string, JsonValue> {
  let text: string
  try {
    text = fs.readFileSync(filePath, "utf8")
  } catch (error) {
    throw new UsageError(`${flag}: cannot read ${filePath}: ${errorMessage(error)}`)
  }
  if (!text.trimStart().startsWith("{")) return parseDotenv(text)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // The parser's message quotes the file, which holds secret values, before any masker knows them.
    throw new UsageError(`${flag}: ${filePath} is not valid JSON`)
  }
  if (!isRecord(parsed)) throw new UsageError(`${flag}: ${filePath} must hold a JSON object`)
  return parsed as Record<string, JsonValue>
}

function parsePairs(pairs: readonly string[], flag: string): [string, string][] {
  return pairs.map((pair) => {
    const separator = pair.indexOf("=")
    // Never echo the argument: for --secret it may be the value itself.
    if (separator <= 0) throw new UsageError(`${flag} expects KEY=value`)
    return [pair.slice(0, separator), pair.slice(separator + 1)]
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error)
  } catch {
    return "an error that cannot be shown"
  }
}
