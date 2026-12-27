import fs from "node:fs"
import type { ReportOrigin } from "../runner/reporters"

export type Env = Readonly<Record<string, string | undefined>>

/** What the CI system says about the run. Anything it does not say is left out, never guessed. */
export interface CiContext extends Omit<ReportOrigin, "shard" | "testsCommit"> {
  /** The commit CI checked out. On a pull request often a temporary merge, which nobody else can find. */
  readonly builtCommit?: string | undefined
  readonly system: string
}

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

/** Another pull request than the CI's own: whether that one comes from a fork is not known. */
function pullRequestOf(named: string | undefined, ci: CiContext | undefined): Pick<ReportOrigin, "pullRequest" | "fork"> {
  return named === undefined || named === ci?.pullRequest ? { pullRequest: ci?.pullRequest, fork: ci?.fork } : { pullRequest: named }
}

export function readCi(env: Env): CiContext | undefined {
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
  }
  // Also `pull_request_target` and the review events.
  if (eventName?.startsWith("pull_request") !== true) return { ...common, commit: builtCommit, branch: env["GITHUB_REF_TYPE"] === "branch" ? text(env, "GITHUB_REF_NAME") : undefined }
  const event = readPullRequestEvent(text(env, "GITHUB_EVENT_PATH"))
  const head = event?.head?.repo?.full_name
  const base = event?.base?.repo?.full_name
  return {
    ...common,
    // GITHUB_SHA is the temporary merge here: without the event the commit is not known.
    commit: event?.head?.sha,
    branch: text(env, "GITHUB_HEAD_REF"),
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
  }
}

function readAzure(env: Env): CiContext {
  const builtCommit = text(env, "BUILD_SOURCEVERSION")
  const collection = text(env, "SYSTEM_COLLECTIONURI")
  const project = text(env, "SYSTEM_TEAMPROJECT")
  const buildId = text(env, "BUILD_BUILDID")
  const common = {
    system: "azure-pipelines",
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
    // For a GitHub repository the id is GitHub's internal one, and the number is the one people see.
    pullRequest: text(env, "SYSTEM_PULLREQUEST_PULLREQUESTNUMBER") ?? text(env, "SYSTEM_PULLREQUEST_PULLREQUESTID"),
    fork: fork === "true" ? true : fork === "false" ? false : undefined,
  }
}

function readBitbucket(env: Env): CiContext {
  const repository = text(env, "BITBUCKET_GIT_HTTP_ORIGIN")
  const commit = text(env, "BITBUCKET_COMMIT")
  const pullRequest = text(env, "BITBUCKET_PR_ID")
  return {
    system: "bitbucket-pipelines",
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
  }
  // A tag build has the tag in BRANCH_NAME.
  if (pullRequest === undefined) {
    const branch = text(env, "TAG_NAME") === undefined ? text(env, "BRANCH_NAME") ?? text(env, "GIT_BRANCH")?.replace(/^origin\//, "") : undefined
    return { ...common, commit: builtCommit, branch }
  }
  // Whether Jenkins built the branch or a temporary merge is not in its variables, so the commit is not known.
  return { ...common, branch: text(env, "CHANGE_BRANCH"), pullRequest, fork: text(env, "CHANGE_FORK") === undefined ? undefined : true }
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
