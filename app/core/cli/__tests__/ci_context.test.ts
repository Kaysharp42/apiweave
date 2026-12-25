import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readRunOrigin, type Env } from "../ci_context"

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
