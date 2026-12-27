import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readBundleContext, readRunOrigin, type Env } from "../ci_context"

const HEAD = "a".repeat(40)
const MERGE = "b".repeat(40)
const TESTS = "c".repeat(40)
const DIGEST = `sha256:${"d".repeat(64)}`

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-ci-"))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** What is known about the run, without the rest. */
function known(env: Env, checkedOut?: string, shard?: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(readRunOrigin(env, checkedOut, shard)).filter(([, value]) => value !== undefined))
}

const GITHUB = { GITHUB_ACTIONS: "true", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "shopflow/shop", GITHUB_RUN_ID: "918" }
const github = { repository: "https://github.com/shopflow/shop", jobUrl: "https://github.com/shopflow/shop/actions/runs/918" }

function githubPullRequest(headRepository: string | null): Env {
  const event = path.join(dir, "event.json")
  const repo = headRepository === null ? null : { full_name: headRepository }
  fs.writeFileSync(event, JSON.stringify({ pull_request: { number: 318, head: { sha: HEAD, repo }, base: { repo: { full_name: "shopflow/shop" } } } }))
  return { ...GITHUB, GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: event, GITHUB_SHA: MERGE, GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "318/merge", GITHUB_HEAD_REF: "fix-payment" }
}

describe("readRunOrigin", () => {
  it("knows nothing outside CI, and does not name the tests' commit there", () => {
    expect(known({ PATH: "/bin" }, TESTS)).toEqual({})
  })

  it("GitHub: a push, a tag, and a pull request by its head commit rather than the temporary merge", () => {
    expect(known({ ...GITHUB, GITHUB_EVENT_NAME: "push", GITHUB_SHA: HEAD, GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "main" })).toEqual({ ...github, commit: HEAD, branch: "main" })
    expect(known({ ...GITHUB, GITHUB_EVENT_NAME: "push", GITHUB_SHA: HEAD, GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v1" })).toEqual({ ...github, commit: HEAD })
    expect(known(githubPullRequest("shopflow/shop"))).toEqual({ ...github, commit: HEAD, branch: "fix-payment", pullRequest: "318", fork: false })
    expect(known(githubPullRequest("someone/shop"))).toMatchObject({ commit: HEAD, fork: true })
  })

  it("GitHub: leaves out what the event does not say", () => {
    // The fork was deleted.
    expect(known(githubPullRequest(null))).toEqual({ ...github, commit: HEAD, branch: "fix-payment", pullRequest: "318" })
    expect(known({ ...githubPullRequest(null), GITHUB_EVENT_PATH: path.join(dir, "missing.json") })).toEqual({ ...github, branch: "fix-payment" })
  })

  it("GitLab: a branch, a merge request, and one tested as a temporary merge", () => {
    const gitlab = { GITLAB_CI: "true", CI_PROJECT_URL: "https://gitlab.com/shopflow/shop", CI_JOB_URL: "https://gitlab.com/shopflow/shop/-/jobs/7" }
    const base = { repository: "https://gitlab.com/shopflow/shop", jobUrl: "https://gitlab.com/shopflow/shop/-/jobs/7" }
    expect(known({ ...gitlab, CI_COMMIT_SHA: HEAD, CI_COMMIT_BRANCH: "main" })).toEqual({ ...base, commit: HEAD, branch: "main" })

    const request = {
      ...gitlab, CI_PROJECT_URL: "https://gitlab.com/someone/shop", CI_MERGE_REQUEST_PROJECT_URL: "https://gitlab.com/shopflow/shop",
      CI_MERGE_REQUEST_IID: "12", CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: "fix-payment", CI_MERGE_REQUEST_PROJECT_ID: "1",
    }
    // GitLab sets the branch's commit to an empty text unless it tests a merge.
    expect(known({ ...request, CI_COMMIT_SHA: HEAD, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: "", CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "2" }))
      .toEqual({ ...base, commit: HEAD, branch: "fix-payment", pullRequest: "12", fork: true })
    expect(known({ ...request, CI_COMMIT_SHA: MERGE, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: HEAD, CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "1" }))
      .toMatchObject({ commit: HEAD, fork: false })
  })

  it("Azure: a branch, and a pull request by the number people see, its address without the login", () => {
    const azure = {
      TF_BUILD: "True", BUILD_REPOSITORY_URI: "https://shopflow@dev.azure.com/shopflow/web/_git/shop",
      SYSTEM_COLLECTIONURI: "https://dev.azure.com/shopflow/", SYSTEM_TEAMPROJECT: "Web shop", BUILD_BUILDID: "77",
    }
    const base = { repository: "https://dev.azure.com/shopflow/web/_git/shop", jobUrl: "https://dev.azure.com/shopflow/Web%20shop/_build/results?buildId=77" }
    expect(known({ ...azure, BUILD_REASON: "IndividualCI", BUILD_SOURCEVERSION: HEAD, BUILD_SOURCEBRANCH: "refs/heads/feature/tools" })).toEqual({ ...base, commit: HEAD, branch: "feature/tools" })
    expect(known({ ...azure, BUILD_REASON: "IndividualCI", BUILD_SOURCEVERSION: HEAD, BUILD_SOURCEBRANCH: "refs/tags/v1" })).toEqual({ ...base, commit: HEAD })

    const request = { ...azure, BUILD_REASON: "PullRequest", BUILD_SOURCEVERSION: MERGE, BUILD_SOURCEBRANCH: "refs/pull/17/merge", SYSTEM_PULLREQUEST_PULLREQUESTID: "90017" }
    expect(known({
      ...request, SYSTEM_PULLREQUEST_SOURCECOMMITID: HEAD, SYSTEM_PULLREQUEST_SOURCEBRANCH: "refs/heads/fix-payment",
      SYSTEM_PULLREQUEST_PULLREQUESTNUMBER: "17", SYSTEM_PULLREQUEST_ISFORK: "False",
    })).toEqual({ ...base, commit: HEAD, branch: "fix-payment", pullRequest: "17", fork: false })
    expect(known(request)).toEqual({ ...base, pullRequest: "90017" })
  })

  it("Bitbucket: a pull request, and nothing about forks", () => {
    expect(known({
      BITBUCKET_BUILD_NUMBER: "5", BITBUCKET_GIT_HTTP_ORIGIN: "http://bitbucket.org/shopflow/shop", BITBUCKET_COMMIT: HEAD, BITBUCKET_BRANCH: "fix-payment", BITBUCKET_PR_ID: "9",
    })).toEqual({ repository: "http://bitbucket.org/shopflow/shop", jobUrl: "http://bitbucket.org/shopflow/shop/pipelines/results/5", commit: HEAD, branch: "fix-payment", pullRequest: "9" })
  })

  it("Jenkins: a branch, a tag, and a pull request without a commit, which may be a temporary merge", () => {
    const jenkins = { JENKINS_URL: "https://ci.example.com/", BUILD_URL: "https://ci.example.com/job/shop/3/", GIT_URL: "git@github.com:shopflow/shop.git", GIT_COMMIT: HEAD }
    const base = { repository: "github.com:shopflow/shop.git", jobUrl: "https://ci.example.com/job/shop/3/" }
    expect(known({ ...jenkins, GIT_BRANCH: "origin/main" })).toEqual({ ...base, commit: HEAD, branch: "main" })
    expect(known({ ...jenkins, BRANCH_NAME: "v1", TAG_NAME: "v1" })).toEqual({ ...base, commit: HEAD })
    const request = { ...jenkins, BRANCH_NAME: "PR-4", CHANGE_ID: "4", CHANGE_BRANCH: "fix-payment" }
    expect(known(request)).toEqual({ ...base, branch: "fix-payment", pullRequest: "4" })
    expect(known({ ...request, CHANGE_FORK: "someone" })).toMatchObject({ fork: true })
  })

  it("lets the APIWEAVE variables win, on any CI and none", () => {
    const own = {
      APIWEAVE_CODE_REPOSITORY: "https://user:token@git.example.com/shop.git?x=1#y", APIWEAVE_CODE_COMMIT: TESTS, APIWEAVE_BRANCH: "release",
      APIWEAVE_PULL_REQUEST: "5", APIWEAVE_TESTS_COMMIT: MERGE, APIWEAVE_BUILD_DIGEST: DIGEST,
    }
    const expected = { repository: "https://git.example.com/shop.git", commit: TESTS, branch: "release", pullRequest: "5", testsCommit: MERGE, buildDigest: DIGEST }
    expect(known(own)).toEqual(expected)
    // The CI's pull request is another one, so what it says about forks does not apply.
    expect(known({ ...GITHUB, GITHUB_SHA: HEAD, ...own })).toEqual({ ...expected, jobUrl: github.jobUrl })
  })

  it("names the tests' commit only when it is not the code's own checkout", () => {
    const request = githubPullRequest("shopflow/shop")
    for (const same of [HEAD, MERGE]) expect(known(request, same)).not.toHaveProperty("testsCommit")
    expect(known(request, TESTS)).toMatchObject({ commit: HEAD, testsCommit: TESTS })
  })

  it("links to web addresses only, without a login", () => {
    const jenkins = { JENKINS_URL: "https://ci.example.com/" }
    expect(known({ ...jenkins, BUILD_URL: "javascript:alert(1)" })).toEqual({})
    expect(known({ ...jenkins, BUILD_URL: "https://user:pass@ci.example.com/job/3/" })).toEqual({ jobUrl: "https://ci.example.com/job/3/" })
  })

  it("refuses a build named by a tag", () => {
    expect(() => readRunOrigin({ APIWEAVE_BUILD_DIGEST: "shop:latest" }, undefined, undefined)).toThrow("APIWEAVE_BUILD_DIGEST must be sha256:")
  })
})

/** What a bundle says about a run whose tests are checked out at `checkedOut`. */
function bundled(env: Env, checkedOut?: string, { shard, key }: { shard?: string; key?: string } = {}): ReturnType<typeof readBundleContext> {
  return readBundleContext(env, readRunOrigin(env, checkedOut, shard), checkedOut, key, "BUNDLE")
}

describe("readBundleContext", () => {
  const shop = { repository: "https://github.com/shopflow/shop", commit: HEAD, branch: "fix-payment" }

  it("GitHub: a pull request names the temporary merge beside its own commit", () => {
    const env = { ...githubPullRequest("someone/shop"), GITHUB_RUN_ATTEMPT: "2", GITHUB_JOB: "e2e", RUNNER_NAME: "runner-7", GITHUB_BASE_REF: "main" }
    expect(bundled(env, MERGE, { shard: "2/4" })).toEqual({
      pipeline: { key: "github-actions:github.com/shopflow/shop:918", attempt: 2, shard: { index: 2, total: 4 } },
      context: {
        code: { ...shop, mergeCommit: MERGE, buildDigest: null },
        tests: shop,
        pullRequest: { number: 318, targetBranch: "main", headCommit: HEAD, fork: true },
        trigger: "pull-request",
        ci: { system: "github-actions", runId: "918", jobId: "e2e", jobName: null, url: github.jobUrl, runner: "runner-7" },
      },
    })
  })

  it("names what started the run and its key on every CI", () => {
    const facts = (env: Env): unknown[] => {
      const { pipeline, context } = bundled(env)
      return [pipeline.key, pipeline.attempt, context.trigger, context.ci?.jobName, context.ci?.runner]
    }
    expect(facts({ ...GITHUB, GITHUB_EVENT_NAME: "workflow_dispatch" })).toEqual(["github-actions:github.com/shopflow/shop:918", 1, "manual", null, null])

    const gitlab = { GITLAB_CI: "true", CI_PROJECT_URL: "https://gitlab.com/shopflow/shop", CI_PIPELINE_ID: "55", CI_PIPELINE_SOURCE: "schedule", CI_JOB_NAME: "e2e 1/2", CI_RUNNER_DESCRIPTION: "shared" }
    expect(facts(gitlab)).toEqual(["gitlab-ci:gitlab.com/shopflow/shop:55", 1, "schedule", "e2e 1/2", "shared"])
    // Jobs run again keep the pipeline's id, with other tests perhaps.
    expect(facts({ ...gitlab, APIWEAVE_TESTS_COMMIT: TESTS })[0]).toBe(`gitlab-ci:gitlab.com/shopflow/shop:55:${TESTS}`)

    expect(facts({
      TF_BUILD: "True", BUILD_REPOSITORY_URI: "https://shopflow@dev.azure.com/shopflow/web/_git/shop", BUILD_BUILDID: "77", BUILD_REASON: "IndividualCI",
      SYSTEM_JOBATTEMPT: "3", SYSTEM_JOBDISPLAYNAME: "E2E", AGENT_NAME: "Agent 1",
    })).toEqual(["azure-pipelines:dev.azure.com/shopflow/web/_git/shop:77", 3, "push", "E2E", "Agent 1"])

    expect(facts({ BITBUCKET_BUILD_NUMBER: "5", BITBUCKET_PIPELINE_UUID: "{ab}", BITBUCKET_STEP_RUN_NUMBER: "1", BITBUCKET_GIT_HTTP_ORIGIN: "http://bitbucket.org/shopflow/shop" }))
      .toEqual(["bitbucket-pipelines:bitbucket.org/shopflow/shop:{ab}", 1, "other", null, null])

    expect(facts({ JENKINS_URL: "https://ci.example.com/jenkins/", BUILD_TAG: "jenkins-shop-3", JOB_NAME: "shop", NODE_NAME: "agent-2", GIT_URL: "git@github.com:shopflow/shop.git" }))
      .toEqual(["jenkins:ci.example.com/jenkins:jenkins-shop-3", 1, "other", "shop", "agent-2"])
  })

  it("Azure: a job's name comes with its stage, except the implicit stage and a blank one", () => {
    const azure = {
      TF_BUILD: "True", BUILD_REPOSITORY_URI: "https://shopflow@dev.azure.com/shopflow/web/_git/shop", BUILD_BUILDID: "77", BUILD_REASON: "IndividualCI",
      SYSTEM_JOBDISPLAYNAME: "E2E",
    }
    const jobNameWith = (stage: string | undefined): unknown => bundled(stage === undefined ? azure : { ...azure, SYSTEM_STAGENAME: stage }).context.ci?.jobName
    expect(jobNameWith("Web")).toBe("Web / E2E")
    expect(jobNameWith("__default")).toBe("E2E")
    expect(jobNameWith(undefined)).toBe("E2E")
    expect(jobNameWith("")).toBe("E2E")
    expect(bundled({ ...azure, SYSTEM_JOBDISPLAYNAME: "", SYSTEM_STAGENAME: "Web" }).context.ci?.jobName).toBeNull()
  })

  it("Jenkins: names the merge once the pipeline says which commit is the branch's own", () => {
    const jenkins = { JENKINS_URL: "https://ci.example.com/", GIT_URL: "https://github.com/shopflow/shop", GIT_COMMIT: MERGE, CHANGE_ID: "4", CHANGE_BRANCH: "fix-payment", CHANGE_TARGET: "main" }
    expect(bundled(jenkins).context.code).toMatchObject({ commit: null, mergeCommit: null })
    expect(bundled({ ...jenkins, APIWEAVE_CODE_COMMIT: HEAD }).context).toMatchObject({ code: { commit: HEAD, mergeCommit: MERGE }, pullRequest: { number: 4, targetBranch: "main", headCommit: HEAD, fork: null } })
  })

  it("keeps the code and the tests apart", () => {
    const push = { ...GITHUB, GITHUB_EVENT_NAME: "push", GITHUB_SHA: TESTS, GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "main" }
    const tests = { repository: "https://github.com/shopflow/shop", commit: TESTS, branch: "main" }
    // A pipeline of the tests' own repository that names the code it tests.
    const code = { APIWEAVE_CODE_REPOSITORY: "https://github.com/shopflow/api", APIWEAVE_CODE_COMMIT: HEAD, APIWEAVE_BRANCH: "release" }
    expect(bundled({ ...push, ...code }, TESTS).context).toMatchObject({ code: { repository: "https://github.com/shopflow/api", commit: HEAD, branch: "release", mergeCommit: null }, tests })
    // Tests fetched from somewhere else: only their commit is known.
    expect(bundled(push, MERGE).context).toMatchObject({ code: tests, tests: { repository: null, commit: MERGE, branch: null } })
    expect(bundled(push).context.tests).toEqual({ repository: null, commit: null, branch: null })
  })

  it("takes a key from the option, then from the variable, and refuses what cannot be one", () => {
    expect(bundled({ ...GITHUB, APIWEAVE_PIPELINE_KEY: "nightly-7" }).pipeline.key).toBe("nightly-7")
    expect(bundled({ APIWEAVE_PIPELINE_KEY: "nightly-7" }, undefined, { key: "mine" }).pipeline.key).toBe("mine")
    expect(bundled({}).pipeline.key).toBe("local:BUNDLE")
    for (const key of ["", "a\nb", "x".repeat(201)]) expect(() => bundled({}, undefined, { key })).toThrow("the pipeline key")
    expect(() => bundled({ APIWEAVE_PULL_REQUEST: "PR-5" })).toThrow("the pull request must be a number")
  })
})
