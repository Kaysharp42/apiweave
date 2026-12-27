import fs from "node:fs"
import type { RunBundleManifest } from "@shared/run-bundle/format"
import type { ReportOrigin } from "../runner/reporters"

export type Env = Readonly<Record<string, string | undefined>>

/** What the CI system says about the run. Anything it does not say is left out, never guessed. */
interface CiContext extends Omit<ReportOrigin, "shard" | "testsCommit"> {
  /** The commit CI checked out. On a pull request often a temporary merge, which nobody else can find. */
  readonly builtCommit?: string | undefined
  readonly system: string
  /** The CI's own number for the whole run, which every job of it shares. */
  readonly runId?: string | undefined
  readonly attempt?: string | undefined
  readonly jobId?: string | undefined
  readonly jobName?: string | undefined
  readonly runner?: string | undefined
  readonly targetBranch?: string | undefined
  readonly trigger: Trigger
}

type Trigger = RunBundleManifest["context"]["trigger"]

/**
 * Where a run belongs: the CI's own variables, with the `APIWEAVE_…` ones over
 * them. `checkedOut` is the commit the tests' folder has checked out. Throws
 * for an `APIWEAVE_BUILD_DIGEST` that is not a digest.
 */
export function readRunOrigin(env: Env, checkedOut: string | undefined, shard: string | undefined): ReportOrigin {
  const ci = readCi(env)
  const buildDigest = text(env, "APIWEAVE_BUILD_DIGEST")
  if (buildDigest !== undefined && !/^sha256:[0-9a-f]{64}$/.test(buildDigest)) {
    throw new Error(`APIWEAVE_BUILD_DIGEST must be sha256: and 64 hexadecimal digits, not '${buildDigest}'. A tag can move to another build; a digest cannot`)
  }
  const origin: ReportOrigin = {
    repository: withoutLogin(text(env, "APIWEAVE_CODE_REPOSITORY") ?? ci?.repository),
    commit: text(env, "APIWEAVE_CODE_COMMIT") ?? ci?.commit,
    branch: text(env, "APIWEAVE_BRANCH") ?? ci?.branch,
    ...pullRequestOf(text(env, "APIWEAVE_PULL_REQUEST"), ci),
    jobUrl: webAddress(ci?.jobUrl),
    buildDigest,
    shard,
  }
  const testsCommit = text(env, "APIWEAVE_TESTS_COMMIT") ?? (ci === undefined ? undefined : checkedOut)
  // Tests in the code's own repository: their commit says nothing the code's does not.
  return testsCommit === origin.commit || testsCommit === ci?.builtCommit ? origin : { ...origin, testsCommit }
}

/**
 * What a run bundle says about where it ran. Nothing in it is masked: the
 * repository, branch and key are compared with those of other runs. Throws for
 * a pull request that is not a number, and for a key nobody could type again.
 */
export function readBundleContext(
  env: Env,
  origin: ReportOrigin,
  checkedOut: string | undefined,
  wantedKey: string | undefined,
  bundleId: string,
): Pick<RunBundleManifest, "pipeline" | "context"> {
  const ci = readCi(env)
  const testsCommit = text(env, "APIWEAVE_TESTS_COMMIT") ?? checkedOut
  const [index, total] = (origin.shard ?? "1/1").split("/").map(Number) as [number, number]
  const code = { repository: stated(origin.repository), commit: stated(origin.commit), branch: stated(origin.branch) }
  return {
    pipeline: {
      key: wantedKeyOf(wantedKey, env) ?? pipelineKey(ci, env) ?? `local:${bundleId}`,
      attempt: attemptOf(ci),
      shard: { index, total },
    },
    context: {
      code: { ...code, mergeCommit: mergeCommitOf(env, ci, origin), buildDigest: stated(origin.buildDigest) },
      tests: testsOf(testsCommit, ci, code),
      pullRequest: bundlePullRequest(ci, origin),
      trigger: ci?.trigger ?? "other",
      ci: ci === undefined
        ? null
        : { system: ci.system, runId: stated(ci.runId), jobId: stated(ci.jobId), jobName: stated(ci.jobName), url: stated(origin.jobUrl), runner: stated(ci.runner) },
    },
  }
}

/**
 * Whether the CI job that wrote a bundle is the one running now; null when
 * either side does not name its job. A job's id can be shared by the copies of
 * a matrix, so the machine has to be the same too, where both name it.
 */
export function isSameJob(
  env: Env,
  written: { readonly system: string; readonly runId?: string | null | undefined; readonly jobId?: string | null | undefined; readonly runner?: string | null | undefined } | null | undefined,
): boolean | null {
  const here = readCi(env)
  if (here?.jobId === undefined || !written?.jobId) return null
  const isSameMachine = !written.runner || here.runner === undefined || here.runner === written.runner
  return here.system === written.system && here.runId === (written.runId ?? undefined) && here.jobId === written.jobId && isSameMachine
}

/** The bundle says null for what nobody stated. */
const stated = <T>(value: T | undefined): T | null => value ?? null

/** Which run of the same CI run this is; 1 where CI does not say. */
function attemptOf(ci: CiContext | undefined): number {
  const attempt = Number(ci?.attempt)
  return Number.isInteger(attempt) && attempt > 0 ? attempt : 1
}

function wantedKeyOf(option: string | undefined, env: Env): string | undefined {
  const wanted = option ?? text(env, "APIWEAVE_PIPELINE_KEY")
  if (wanted === undefined || /^[^\p{Cc}]{1,200}$/u.test(wanted)) return wanted
  throw new Error("the pipeline key (--pipeline or APIWEAVE_PIPELINE_KEY) must be 1 to 200 characters on one line")
}

/** The key every job of one CI run arrives at by itself; undefined outside CI. */
function pipelineKey(ci: CiContext | undefined, env: Env): string | undefined {
  // A Jenkins build is named by its server: the checkout's address differs between jobs.
  const place = withoutLogin(ci?.system === "jenkins" ? text(env, "JENKINS_URL") : ci?.repository)
  if (ci?.runId === undefined || place === undefined) return undefined
  // GitLab keeps the pipeline's id when jobs run again, and by then the tests may be others.
  const tests = ci.system === "gitlab-ci" ? text(env, "APIWEAVE_TESTS_COMMIT") : undefined
  return [ci.system, place.replace(/^[a-z]+:\/\//i, "").replace(/\/*$/, "").replace(/\.git$/, ""), ci.runId, ...(tests === undefined ? [] : [tests])].join(":")
}

/** The temporary merge CI built for its pull request. Unknown when the branch's own commit is, or when the code is not what CI checked out. */
function mergeCommitOf(env: Env, ci: CiContext | undefined, origin: ReportOrigin): string | null {
  if (ci?.pullRequest === undefined || ci.pullRequest !== origin.pullRequest) return null
  if (text(env, "APIWEAVE_CODE_REPOSITORY") !== undefined && origin.repository !== withoutLogin(ci.repository)) return null
  return origin.commit === undefined || ci.builtCommit === origin.commit ? null : stated(ci.builtCommit)
}

type Checkout = RunBundleManifest["context"]["tests"]

/** The tests' own checkout. Tests in a checkout CI made itself are what CI says about it. */
function testsOf(commit: string | undefined, ci: CiContext | undefined, code: Checkout): Checkout {
  if (commit === undefined) return { repository: null, commit: null, branch: null }
  if (commit === code.commit) return code
  if (commit === ci?.builtCommit) return { repository: stated(withoutLogin(ci.repository)), commit: ci.commit ?? commit, branch: stated(ci.branch) }
  return { repository: null, commit, branch: null }
}

function bundlePullRequest(ci: CiContext | undefined, { pullRequest, commit, fork }: ReportOrigin): RunBundleManifest["context"]["pullRequest"] {
  if (pullRequest === undefined) return null
  if (!/^[1-9]\d{0,14}$/.test(pullRequest)) throw new Error(`the pull request must be a number, not '${pullRequest}'`)
  return {
    number: Number(pullRequest),
    targetBranch: stated(pullRequest === ci?.pullRequest ? ci.targetBranch : undefined),
    headCommit: stated(commit),
    fork: stated(fork),
  }
}

/** Another pull request than the CI's own: whether that one comes from a fork is not known. */
function pullRequestOf(named: string | undefined, ci: CiContext | undefined): Pick<ReportOrigin, "pullRequest" | "fork"> {
  return named === undefined || named === ci?.pullRequest ? { pullRequest: ci?.pullRequest, fork: ci?.fork } : { pullRequest: named }
}

function readCi(env: Env): CiContext | undefined {
  if (env["GITHUB_ACTIONS"] === "true") return readGitHub(env)
  if (env["GITLAB_CI"] === "true") return readGitLab(env)
  if (env["TF_BUILD"]?.toLowerCase() === "true") return readAzure(env)
  if (text(env, "BITBUCKET_BUILD_NUMBER") !== undefined) return readBitbucket(env)
  if (text(env, "JENKINS_URL") !== undefined) return readJenkins(env)
  return undefined
}

function readGitHub(env: Env): CiContext {
  const server = text(env, "GITHUB_SERVER_URL")
  const name = text(env, "GITHUB_REPOSITORY")
  const runId = text(env, "GITHUB_RUN_ID")
  const repository = server === undefined || name === undefined ? undefined : `${server}/${name}`
  const builtCommit = text(env, "GITHUB_SHA")
  const eventName = text(env, "GITHUB_EVENT_NAME")
  const common = {
    system: "github-actions",
    repository,
    builtCommit,
    jobUrl: repository === undefined || runId === undefined ? undefined : `${repository}/actions/runs/${runId}`,
    runId,
    attempt: text(env, "GITHUB_RUN_ATTEMPT"),
    jobId: text(env, "GITHUB_JOB"),
    runner: text(env, "RUNNER_NAME"),
    trigger: triggerOf(eventName?.replace(/^pull_request.*$/, "pull_request"), { push: "push", pull_request: "pull-request", schedule: "schedule", workflow_dispatch: "manual" }),
  }
  const isPullRequest = common.trigger === "pull-request"
  if (!isPullRequest) return { ...common, commit: builtCommit, branch: env["GITHUB_REF_TYPE"] === "branch" ? text(env, "GITHUB_REF_NAME") : undefined }
  const event = readPullRequestEvent(text(env, "GITHUB_EVENT_PATH"))
  const head = event?.head?.repo?.full_name
  const base = event?.base?.repo?.full_name
  return {
    ...common,
    // GITHUB_SHA is the temporary merge here: without the event the commit is not known.
    commit: event?.head?.sha,
    branch: text(env, "GITHUB_HEAD_REF"),
    targetBranch: text(env, "GITHUB_BASE_REF"),
    pullRequest: event?.number?.toString(),
    fork: head === undefined || base === undefined ? undefined : head !== base,
  }
}

interface PullRequestEvent {
  readonly number?: number
  /** `repo` is null once the fork is deleted. */
  readonly head?: { readonly sha?: string; readonly repo?: { readonly full_name?: string } | null }
  readonly base?: { readonly repo?: { readonly full_name?: string } | null }
}

function readPullRequestEvent(file: string | undefined): PullRequestEvent | undefined {
  if (file === undefined) return undefined
  try {
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { readonly pull_request?: PullRequestEvent }).pull_request
  } catch {
    return undefined
  }
}

function readGitLab(env: Env): CiContext {
  const builtCommit = text(env, "CI_COMMIT_SHA")
  const source = text(env, "CI_MERGE_REQUEST_SOURCE_PROJECT_ID")
  const target = text(env, "CI_MERGE_REQUEST_PROJECT_ID")
  return {
    repository: text(env, "CI_MERGE_REQUEST_PROJECT_URL") ?? text(env, "CI_PROJECT_URL"),
    // Set only when GitLab tests a temporary merge; otherwise the built commit is the branch's own.
    commit: text(env, "CI_MERGE_REQUEST_SOURCE_BRANCH_SHA") ?? builtCommit,
    builtCommit,
    branch: text(env, "CI_MERGE_REQUEST_SOURCE_BRANCH_NAME") ?? text(env, "CI_COMMIT_BRANCH"),
    pullRequest: text(env, "CI_MERGE_REQUEST_IID"),
    fork: source === undefined || target === undefined ? undefined : source !== target,
    jobUrl: text(env, "CI_JOB_URL"),
    system: "gitlab-ci",
    // GitLab gives no attempt number.
    runId: text(env, "CI_PIPELINE_ID"),
    jobId: text(env, "CI_JOB_ID"),
    jobName: text(env, "CI_JOB_NAME"),
    runner: text(env, "CI_RUNNER_DESCRIPTION"),
    targetBranch: text(env, "CI_MERGE_REQUEST_TARGET_BRANCH_NAME"),
    trigger: triggerOf(text(env, "CI_PIPELINE_SOURCE"), { push: "push", merge_request_event: "pull-request", schedule: "schedule", web: "manual" }),
  }
}

function readAzure(env: Env): CiContext {
  const builtCommit = text(env, "BUILD_SOURCEVERSION")
  const collection = text(env, "SYSTEM_COLLECTIONURI")
  const project = text(env, "SYSTEM_TEAMPROJECT")
  const buildId = text(env, "BUILD_BUILDID")
  const common = {
    system: "azure-pipelines",
    runId: buildId,
    attempt: text(env, "SYSTEM_JOBATTEMPT"),
    jobId: text(env, "SYSTEM_JOBID"),
    jobName: jobNameOf(text(env, "SYSTEM_STAGENAME"), text(env, "SYSTEM_JOBDISPLAYNAME")),
    runner: text(env, "AGENT_NAME"),
    trigger: triggerOf(text(env, "BUILD_REASON"), { IndividualCI: "push", BatchedCI: "push", PullRequest: "pull-request", Schedule: "schedule", Manual: "manual" }),
    repository: text(env, "BUILD_REPOSITORY_URI"),
    builtCommit,
    jobUrl: collection === undefined || project === undefined || buildId === undefined
      ? undefined
      : `${collection.replace(/\/*$/, "/")}${encodeURIComponent(project)}/_build/results?buildId=${encodeURIComponent(buildId)}`,
  }
  const branch = text(env, "BUILD_SOURCEBRANCH")
  if (env["BUILD_REASON"] !== "PullRequest") return { ...common, commit: builtCommit, branch: branch?.startsWith("refs/heads/") === true ? shortBranch(branch) : undefined }
  const fork = env["SYSTEM_PULLREQUEST_ISFORK"]?.toLowerCase()
  return {
    ...common,
    // BUILD_SOURCEVERSION is the temporary merge here.
    commit: text(env, "SYSTEM_PULLREQUEST_SOURCECOMMITID"),
    branch: shortBranch(text(env, "SYSTEM_PULLREQUEST_SOURCEBRANCH")),
    targetBranch: shortBranch(text(env, "SYSTEM_PULLREQUEST_TARGETBRANCH")),
    // For a GitHub repository the id is GitHub's internal one, and the number is the one people see.
    pullRequest: text(env, "SYSTEM_PULLREQUEST_PULLREQUESTNUMBER") ?? text(env, "SYSTEM_PULLREQUEST_PULLREQUESTID"),
    fork: fork === "true" ? true : fork === "false" ? false : undefined,
  }
}

/** Two stages often have a job of the same name, so the stage comes first. Azure's implicit stage has no name worth showing. */
function jobNameOf(stage: string | undefined, job: string | undefined): string | undefined {
  if (job === undefined) return undefined
  return stage === undefined || stage === "__default" ? job : `${stage} / ${job}`
}

function readBitbucket(env: Env): CiContext {
  const repository = text(env, "BITBUCKET_GIT_HTTP_ORIGIN")
  const commit = text(env, "BITBUCKET_COMMIT")
  const pullRequest = text(env, "BITBUCKET_PR_ID")
  return {
    system: "bitbucket-pipelines",
    runId: text(env, "BITBUCKET_PIPELINE_UUID"),
    attempt: text(env, "BITBUCKET_STEP_RUN_NUMBER"),
    jobId: text(env, "BITBUCKET_STEP_UUID"),
    // Its variables do not tell a push from a schedule or a person.
    trigger: pullRequest === undefined ? "other" : "pull-request",
    targetBranch: text(env, "BITBUCKET_PR_DESTINATION_BRANCH"),
    repository,
    commit,
    builtCommit: commit,
    branch: text(env, "BITBUCKET_BRANCH"),
    pullRequest,
    jobUrl: repository === undefined ? undefined : `${repository}/pipelines/results/${text(env, "BITBUCKET_BUILD_NUMBER")!}`,
  }
}

function readJenkins(env: Env): CiContext {
  const builtCommit = text(env, "GIT_COMMIT")
  const pullRequest = text(env, "CHANGE_ID")
  const common = {
    system: "jenkins",
    repository: text(env, "GIT_URL"),
    builtCommit,
    jobUrl: text(env, "BUILD_URL"),
    runId: text(env, "BUILD_TAG"),
    jobName: text(env, "JOB_NAME"),
    runner: text(env, "NODE_NAME"),
    targetBranch: text(env, "CHANGE_TARGET"),
    trigger: pullRequest === undefined ? "other" as const : "pull-request" as const,
  }
  // A tag build has the tag in BRANCH_NAME.
  if (pullRequest === undefined) {
    const branch = text(env, "TAG_NAME") === undefined ? text(env, "BRANCH_NAME") ?? text(env, "GIT_BRANCH")?.replace(/^origin\//, "") : undefined
    return { ...common, commit: builtCommit, branch }
  }
  // Whether Jenkins built the branch or a temporary merge is not in its variables, so the commit is not known.
  return { ...common, branch: text(env, "CHANGE_BRANCH"), pullRequest, fork: text(env, "CHANGE_FORK") === undefined ? undefined : true }
}

/** The CI's own word for what started it, in ours. */
function triggerOf(word: string | undefined, known: Readonly<Record<string, Trigger>>): Trigger {
  return known[word ?? ""] ?? "other"
}

/** A variable's value; undefined when it is not set or blank, which CI systems use for "none". */
function text(env: Env, name: string): string | undefined {
  const value = env[name]?.trim()
  return value === "" ? undefined : value
}

function shortBranch(ref: string | undefined): string | undefined {
  return ref?.replace(/^refs\/heads\//, "")
}

/** A repository's address without user, password, query or fragment; `git@host:path` loses its user too. */
function withoutLogin(address: string | undefined): string | undefined {
  if (address === undefined) return undefined
  if (!URL.canParse(address) || !address.includes("://")) return address.replace(/^[^/@]*@/, "")
  const url = new URL(address)
  url.username = ""
  url.password = ""
  url.search = ""
  url.hash = ""
  return url.href
}

/** An http(s) address without a login: it becomes a link in the report, so nothing else may pass. */
function webAddress(address: string | undefined): string | undefined {
  if (address === undefined || !/^https?:\/\//i.test(address) || !URL.canParse(address)) return undefined
  const url = new URL(address)
  url.username = ""
  url.password = ""
  return url.href
}
