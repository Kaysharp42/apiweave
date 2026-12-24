import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GitAccountRef } from "@shared/types/GitAccountRef"
import { initDatabase, type InitializedDatabase } from "../../db"
import { WorkspaceRepository } from "../../repositories"
import { HostCliService, type HostCliCommand, type HostCliRunOptions } from "../accounts/host_cli_service"
import { CodeLink } from "../code_link"
import type { GitExecOutcome } from "../git_process"
import { GitService } from "../git_service"

let root: string
let folder: string
let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workspaceId: string
let binding: { branch: string; baseBranch: string; account: GitAccountRef | null }
let pulls: unknown[]
let calls: string[]
/** Logins whose token sees the repository. */
let seenBy: string[]
let now: number
let link: CodeLink
const pickDirectory = vi.fn()

const exited = (stdout: string): GitExecOutcome => ({ status: "exited", exitCode: 0, errorCode: undefined, stdout, stderr: "" })

const run = async (command: HostCliCommand, args: readonly string[], options: HostCliRunOptions): Promise<GitExecOutcome> => {
  const line = `${command} ${args.join(" ")}`
  calls.push(line)
  if (args[0] === "--version") return exited(`${command} version 2.97.0\n`)
  if (line === "gh auth status --json hosts") {
    const entry = (login: string, active: boolean) => ({ state: "success", active, host: "github.com", login, gitProtocol: "https" })
    return exited(JSON.stringify({ hosts: { "github.com": [entry("other", false), entry("me", true)] } }))
  }
  if (args[0] === "auth" && args[1] === "token") return exited(`gho_${args.at(-1)?.slice("--user=".length)}\n`)
  if (command === "glab") return exited(JSON.stringify({ hosts: [] }))
  if (args[0] === "api") {
    if (seenBy.includes(options.env?.GH_TOKEN?.slice("gho_".length) ?? "")) return exited(JSON.stringify(pulls))
    return { ...exited('{"message":"Not Found"}'), exitCode: 1, stderr: "gh: Not Found (HTTP 404)" }
  }
  throw new Error(`unexpected call: ${line}`)
}

function pull(number: number, patch: Record<string, unknown> = {}): Record<string, unknown> {
  const repo = { full_name: "acme/shop-api" }
  return {
    number,
    state: "closed",
    merged_at: "2026-10-01T10:00:00Z",
    html_url: `https://github.com/acme/shop-api/pull/${number}`,
    head: { ref: "feat/checkout", repo },
    base: { repo },
    ...patch,
  }
}

function file(name: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  writeFileSync(path.join(root, name), text)
}

/** Every entry under `directory` with its time and content, to show that nothing was written. */
function snapshot(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .sort()
    .map((name) => {
      const full = path.join(directory, name)
      const stats = statSync(full)
      return `${name} ${stats.mtimeMs} ${stats.isFile() ? readFileSync(full, "utf8") : ""}`
    })
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "apiweave-link-"))
  folder = path.join(root, "code")
  // An included file that would send the lookup elsewhere, were includes followed.
  file("code/.git/config", '[remote "origin"]\n\turl = git@github.com:acme/shop-api.git\n\turl = https://github.com/acme/mirror.git\n[include]\n\tpath = other\n')
  file("code/.git/other", '[remote "origin"]\n\turl = https://evil.example/x/y.git\n')
  file("code/.git/HEAD", "ref: refs/heads/main\n")
  mkdirSync(path.join(root, "neutral"))
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workspaceId = workspaces.create({ name: "Shop", slug: "shop" }).workspaceId
  binding = { branch: "feat/checkout", baseBranch: "main", account: null }
  pulls = [pull(7)]
  calls = []
  seenBy = ["me", "other", "work"]
  now = 0
  const git = new GitService({ hooksDir: path.join(root, "neutral") })
  link = new CodeLink({
    workspaces,
    bindingOf: () => binding,
    agentFolder: () => "/src/from-agent",
    pickDirectory,
    originUrl: (config) => git.originUrl(config, path.join(root, "neutral")),
    hostCli: new HostCliService({ run }),
    now: () => now,
  })
  pickDirectory.mockReset().mockResolvedValue(folder)
})

afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const apiCalls = () => calls.filter((call) => call.startsWith("gh api"))

describe("CodeLink", () => {
  it("links one folder to a workspace, starting the dialog at an agent's, and forgets it with the workspace", async () => {
    expect(await link.codeFolder(workspaceId)).toBeNull()

    expect(await link.chooseCodeFolder(workspaceId)).toEqual({ folder, branch: "main", onMain: true, problem: null })
    expect(pickDirectory).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "/src/from-agent" }))

    workspaces.delete(workspaceId)
    expect(workspaces.getCodeFolder(workspaceId)).toBeUndefined()
  })

  it("asks origin's host for the pull request of the open branch, once a minute, and writes nothing in the folder", async () => {
    await link.chooseCodeFolder(workspaceId)
    const before = snapshot(folder)
    // The window hands the system browser only an address spelled `https://`.
    pulls = [pull(7, { html_url: "HTTPS://github.com/acme/shop-api/pull/7" })]

    const [first, second] = await Promise.all([link.codePullRequest(workspaceId), link.codePullRequest(workspaceId)])

    expect(first).toEqual({
      provider: "github",
      number: 7,
      state: "merged",
      mergedAt: "2026-10-01T10:00:00Z",
      repository: "acme/shop-api",
      url: "https://github.com/acme/shop-api/pull/7",
    })
    expect(second).toEqual(first)
    expect(apiCalls()).toHaveLength(1)
    expect(apiCalls()[0]).toContain("repos/acme/shop-api/pulls?state=all")
    expect(apiCalls()[0]).toContain("head=acme%3Afeat%2Fcheckout")
    // The workspace has no account, so the host's active one is used.
    expect(calls).toContain("gh auth token --hostname=github.com --user=me")
    expect(snapshot(folder)).toEqual(before)

    now += 61_000
    await link.codePullRequest(workspaceId)
    expect(apiCalls()).toHaveLength(2)
  })

  it("asks the workspace's account, then the host's others, until one sees the repository", async () => {
    await link.chooseCodeFolder(workspaceId)
    binding = { ...binding, account: { provider: "github", host: "github.com", login: "work" } }
    seenBy = ["other"]

    expect((await link.codePullRequest(workspaceId))?.number).toBe(7)
    expect(calls.filter((call) => call.startsWith("gh auth token")).map((call) => call.split("--user=")[1])).toEqual(["work", "me", "other"])

    // One answer is kept for the whole attempt.
    await link.codePullRequest(workspaceId)
    expect(apiCalls()).toHaveLength(3)
  })

  it("is null when there is nothing to say: main open, a fork's branch, a link elsewhere, or a host that fails", async () => {
    await link.chooseCodeFolder(workspaceId)
    const ask = () => {
      now += 61_000
      return link.codePullRequest(workspaceId)
    }

    pulls = [pull(8, { head: { ref: "feat/checkout", repo: { full_name: "someone/shop-api" } } })]
    expect(await ask()).toBeNull()
    pulls = [pull(9, { html_url: "https://evil.example/acme/shop-api/pull/9" })]
    expect(await ask()).toBeNull()
    pulls = { message: "Not Found" } as unknown as unknown[]
    expect(await ask()).toBeNull()

    binding = { ...binding, branch: "main" }
    calls = []
    expect(await ask()).toBeNull()
    expect(calls).toEqual([])
  })
})
