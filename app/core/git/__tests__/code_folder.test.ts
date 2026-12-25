import { promises as fs } from "node:fs"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readCheckedOutCommit, readCodeHead } from "../code_folder"

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "apiweave-code-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function file(name: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  writeFileSync(path.join(root, name), `${text}\n`)
}

const read = async (folder: string) => {
  const { branch, onMain, problem } = await readCodeHead(path.join(root, folder))
  return { branch, onMain, problem }
}

describe("readCodeHead", () => {
  it("says whether the branch is the code's main one: origin's HEAD, through a worktree's commondir, else main or master", async () => {
    file("repo/.git/HEAD", "ref: refs/heads/develop")
    file("repo/.git/refs/remotes/origin/HEAD", "ref: refs/remotes/origin/develop")
    file("repo/.git/worktrees/fix/HEAD", "ref: refs/heads/main")
    file("repo/.git/worktrees/fix/commondir", "../..")
    file("fix/.git", `gitdir: ${path.join(root, "repo/.git/worktrees/fix")}`)
    file("plain/.git/HEAD", "ref: refs/heads/master")
    file("detached/.git/HEAD", "a".repeat(40))
    file("reftable/.git/HEAD", "ref: refs/heads/.invalid")
    file("none/readme", "")
    mkdirSync(path.join(root, "repo/src"))

    expect(await read("repo/src")).toEqual({ branch: "develop", onMain: true, problem: null })
    // origin names develop, so this worktree's main is not the main one.
    expect(await read("fix")).toEqual({ branch: "main", onMain: false, problem: null })
    expect(await read("plain")).toEqual({ branch: "master", onMain: true, problem: null })
    expect(await read("detached")).toEqual({ branch: null, onMain: false, problem: null })
    expect(await read("reftable")).toEqual({ branch: null, onMain: false, problem: null })
    expect(await read("none")).toEqual({ branch: null, onMain: false, problem: "not_git" })
    expect(await read("gone")).toEqual({ branch: null, onMain: false, problem: "missing" })
  })

  it("opens nothing a link leads to on the network, and still follows local links", async () => {
    // Faked: Windows makes links only for some accounts, and a real network target would sign in to it.
    const links = new Map<string, string>()
    const lstat = fs.lstat.bind(fs)
    vi.spyOn(fs, "lstat").mockImplementation((async (file: string) =>
      links.has(file) ? { isSymbolicLink: () => true } : lstat(file)) as typeof fs.lstat)
    vi.spyOn(fs, "readlink").mockImplementation((async (file: string) => links.get(file)) as typeof fs.readlink)
    const stat = vi.spyOn(fs, "stat")
    file("repo/.git/HEAD", "ref: refs/heads/feat")
    file("repo/.git/config", "")
    file("repo/.git/refs/remotes/origin/HEAD", "ref: refs/remotes/origin/feat")
    const folder = path.join(root, "repo")
    const at = (name: string) => path.join(folder, ...name.split("/"))
    const headWith = async (name: string, target: string) => {
      links.clear()
      links.set(at(name), target)
      stat.mockClear()
      const head = await readCodeHead(folder)
      return { head, opened: stat.mock.calls.map(([opened]) => String(opened)) }
    }

    for (const target of ["\\\\host\\share", "//host/share", "\\\\?\\UNC\\host\\share"]) {
      const linked = await headWith(".git", target)
      expect(linked.head.problem).toBe("not_git")
      expect(linked.opened).not.toContain(at(".git"))
    }
    const head = await headWith(".git/HEAD", "//host/share/HEAD")
    expect(head.head.branch).toBeNull()
    expect(head.opened).not.toContain(at(".git/HEAD"))
    // A directory part of the way is followed like any other link.
    const refs = await headWith(".git/refs", "//host/share/refs")
    expect(refs.head.onMain).toBe(false)
    expect(refs.opened).not.toContain(at(".git/refs/remotes/origin/HEAD"))
    expect((await headWith(".git/config", "//host/share/config")).head.configFile).toBeNull()
    // Local, and then to the network: refused all the same.
    links.clear()
    links.set(at(".git/config"), at("elsewhere"))
    links.set(at("elsewhere"), "//host/share/config")
    expect((await readCodeHead(folder)).configFile).toBeNull()

    links.set(at("elsewhere"), at(".git/HEAD"))
    expect(await readCodeHead(folder)).toMatchObject({ branch: "feat", onMain: true, configFile: at(".git/config") })
  })

  it("gives up on a folder that does not answer, and does not read it again while the first read hangs", async () => {
    const stat = vi.spyOn(fs, "stat").mockReturnValue(new Promise(() => undefined))
    const folder = path.join(root, "slow")

    const answers = await Promise.all([readCodeHead(folder, 20), readCodeHead(folder, 20)])
    answers.push(await readCodeHead(folder, 20))

    expect(answers.map((head) => head.problem)).toEqual(["missing", "missing", "missing"])
    expect(stat).toHaveBeenCalledTimes(1)
  })
})

describe("readCheckedOutCommit", () => {
  const one = "1".repeat(40)
  const two = "2".repeat(40)

  it("reads a detached HEAD, a branch in its own file, and one that is packed", async () => {
    file("repo/.git/HEAD", `${one}\n`)
    file("repo/tests/keep", "")
    expect(await readCheckedOutCommit(path.join(root, "repo", "tests"))).toBe(one)

    file("repo/.git/HEAD", "ref: refs/heads/feature/pay\n")
    file("repo/.git/packed-refs", `# pack-refs with: peeled fully-peeled sorted \n${one} refs/heads/feature/pay\n${two} refs/heads/pay\n`)
    expect(await readCheckedOutCommit(path.join(root, "repo"))).toBe(one)

    file("repo/.git/refs/heads/feature/pay", `${two}\n`)
    expect(await readCheckedOutCommit(path.join(root, "repo"))).toBe(two)
  })

  it("finds a worktree's branch in the repository it belongs to", async () => {
    file("main/.git/refs/heads/pay", `${one}\n`)
    file("main/.git/worktrees/w/HEAD", "ref: refs/heads/pay\n")
    file("main/.git/worktrees/w/commondir", "../..\n")
    file("w/.git", `gitdir: ${path.join(root, "main", ".git", "worktrees", "w")}\n`)
    expect(await readCheckedOutCommit(path.join(root, "w"))).toBe(one)
  })

  it("says nothing for a branch without a commit, or a file that holds something else", async () => {
    file("new/.git/HEAD", "ref: refs/heads/main\n")
    expect(await readCheckedOutCommit(path.join(root, "new"))).toBeUndefined()
    file("new/.git/refs/heads/main", "not a commit\n")
    expect(await readCheckedOutCommit(path.join(root, "new"))).toBeUndefined()
  })
})
