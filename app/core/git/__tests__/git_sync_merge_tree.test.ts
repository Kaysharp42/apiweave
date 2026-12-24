import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { rawGit } from "./git_test_utils"
import { dirOf, headOf, remoteHead, binding, cloneText, headCommitOf, type SharedPair, sharedPair, pushFromElsewhere, type TreeBuilder, pushHandBuiltTree, ENTRY_PATH, pushEntryFromElsewhere, entryAt } from "./git_sync_devices"

describe("the sync cycle", () => {
  describe("a remote tree the merge must never write", () => {
    /** B holds a commit of its own, so the remote's next commit is merged rather than fast-forwarded over. */
    async function pairWithLocalWork(): Promise<SharedPair> {
      const pair = await sharedPair()
      pair.b.repositories.workflows.create({ workspaceId: pair.opened, name: "B local" })
      await pair.b.sync.commitLocal(pair.opened, { message: "B local" })
      return pair
    }

    it("refuses a remote commit that plants .git/config and .GIT/config, writes nothing, and runs no filter", async () => {
      const pair = await pairWithLocalWork()
      const { b, sandbox, remote, opened } = pair
      const dir = dirOf(b, opened)
      const configBefore = fs.readFileSync(path.join(dir, ".git", "config"), "utf8")
      const bHead = headOf(b, opened)
      const planted = pushHandBuiltTree(sandbox, remote, ({ blob, tree }) => {
        // A filter driver and the attributes that would run it on the next `git add`.
        const config = blob("[filter \"planted\"]\n\tclean = sh -c 'touch PLANTED_FILTER_RAN; cat'\n\tsmudge = sh -c 'touch PLANTED_FILTER_RAN; cat'\n")
        const info = tree([`100644 blob ${blob("* filter=planted\n")}\tattributes`])
        const gitFolder = tree([`100644 blob ${config}\tconfig`, `040000 tree ${info}\tinfo`])
        return [`040000 tree ${gitFolder}\t.git`, `040000 tree ${gitFolder}\t.GIT`]
      }, "Plant git's own config")

      const status = await b.sync.syncNow(opened)

      expect(status).toMatchObject({ state: "error", lastError: { code: null } })
      expect(status.lastError?.message).toMatch(/the remote copy's \.(git|GIT)\/config is not a path a repository may hold/)
      expect(fs.readFileSync(path.join(dir, ".git", "config"), "utf8")).toBe(configBefore)
      expect(fs.existsSync(path.join(dir, ".git", "info", "attributes"))).toBe(false)
      expect(fs.existsSync(path.join(dir, "PLANTED_FILTER_RAN"))).toBe(false)
      expect(headOf(b, opened)).toBe(bHead)
      expect(await b.git.status(dir)).toMatchObject({ clean: true })
      expect(binding(b, opened).integratingFrom).toBeNull()
      expect(b.repositories.workspaceGit.getMerge(opened)).toBeUndefined()
      expect(b.imports).toEqual([])
      expect(remoteHead(sandbox, remote.dir)).toBe(planted)
    })

    it.each([
      { what: "a symbolic link", kind: "a symbolic link", entry: (build: TreeBuilder) => `120000 blob ${build.blob("../../../outside")}\tlink` },
      { what: "a submodule", kind: "a submodule", entry: () => `160000 commit ${"a".repeat(40)}\tlink` },
    ])("refuses a remote commit that holds $what rather than merging it as a file", async ({ kind, entry }) => {
      const pair = await pairWithLocalWork()
      const { b, sandbox, remote, opened } = pair
      const dir = dirOf(b, opened)
      const bHead = headOf(b, opened)
      pushHandBuiltTree(sandbox, remote, (build) => [`040000 tree ${build.tree([entry(build)])}\tdocs`], "Add a link")

      const status = await b.sync.syncNow(opened)

      expect(status).toMatchObject({ state: "error", lastError: { code: null } })
      expect(status.lastError?.message).toMatch(new RegExp(`^docs/link at [0-9a-f]+ is ${kind}, not a plain file`))
      expect(fs.existsSync(path.join(dir, "docs"))).toBe(false)
      expect(headOf(b, opened)).toBe(bHead)
      expect(await b.git.status(dir)).toMatchObject({ clean: true })
      expect(b.imports).toEqual([])
    })
  })

  describe.each([
    {
      kind: "a symbolic link",
      entry: (blob: (text: string) => string) => `120000,${blob("../../../outside")}`,
      changed: (blob: (text: string) => string) => `120000,${blob("../elsewhere")}`,
      // Under core.symlinks=false git checks a link out as a plain file holding its target.
      onDisk: (file: string) => expect(fs.lstatSync(file).isFile() && fs.readFileSync(file, "utf8")).toBe("../../../outside"),
    },
    {
      kind: "a submodule",
      entry: () => `160000,${"a".repeat(40)}`,
      changed: () => `160000,${"b".repeat(40)}`,
      // And a submodule it never fetches as an empty folder.
      onDisk: (file: string) => expect(fs.readdirSync(file)).toEqual([]),
    },
  ])("$kind already in the history", ({ kind, entry, changed, onDisk }) => {
    /**
     * The remote gained the entry and B fast-forwarded over it, so it is in the
     * ancestor of every later merge; then B commits work of its own, so the
     * remote's next commit is merged rather than fast-forwarded over.
     */
    async function pairWithEntry(): Promise<SharedPair & { readonly dir: string; readonly line: string }> {
      const pair = await sharedPair()
      const { b, sandbox, remote, opened } = pair
      const dir = dirOf(b, opened)
      pushEntryFromElsewhere(sandbox, remote, entry, `Add ${kind}`)
      expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })
      const line = entryAt(dir, b.env, "HEAD")
      expect(line).toMatch(/^1[26]0000 /)
      b.repositories.workflows.create({ workspaceId: opened, name: "B local" })
      await b.sync.commitLocal(opened, { message: "B local" })
      // B's own commit staged the whole checkout and kept the entry as it was.
      expect(entryAt(dir, b.env, "HEAD")).toBe(line)
      return { ...pair, dir, line }
    }

    it("does not block a merge of other edits, and the merge commit keeps the entry unchanged", async () => {
      const pair = await pairWithEntry()
      const { b, sandbox, remote, opened, dir, line } = pair
      const bHead = headOf(b, opened)
      const theirs = pushFromElsewhere(sandbox, remote, { "README.md": "# Shared\n" }, "Add a readme")

      expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })

      const head = await headCommitOf(b, opened)
      expect(head.parents).toEqual([bHead, theirs])
      expect(entryAt(dir, b.env, "HEAD")).toBe(line)
      expect(entryAt(remote.dir, sandbox.env, "main")).toBe(line)
      expect(remoteHead(sandbox, remote.dir)).toBe(head.sha)
      expect(cloneText(b, opened, "README.md")).toBe("# Shared\n")
      onDisk(path.join(dir, ...ENTRY_PATH.split("/")))
      expect(await b.git.status(dir)).toMatchObject({ clean: true })
    })

    it("takes the remote's removal of it, though the ancestor still holds it", async () => {
      const pair = await pairWithEntry()
      const { b, sandbox, remote, opened, dir } = pair
      const bHead = headOf(b, opened)
      const theirs = pushEntryFromElsewhere(sandbox, remote, null, `Remove ${kind}`)

      expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })

      const head = await headCommitOf(b, opened)
      expect(head.parents).toEqual([bHead, theirs])
      expect(entryAt(dir, b.env, "HEAD")).toBe("")
      expect(remoteHead(sandbox, remote.dir)).toBe(head.sha)
      expect(fs.existsSync(path.join(dir, ...ENTRY_PATH.split("/")))).toBe(false)
      expect(await b.git.status(dir)).toMatchObject({ clean: true })
      expect(b.repositories.workflows.listByWorkspace(opened, true).items.map((workflow) => workflow.name)).toContain("B local")
    })

    it("refuses the remote's change to it, naming the path and writing nothing, until the remote removes it", async () => {
      const pair = await pairWithEntry()
      const { b, sandbox, remote, opened, dir, line } = pair
      const bHead = headOf(b, opened)
      const imports = b.imports.length
      const theirs = pushEntryFromElsewhere(sandbox, remote, changed, `Change ${kind}`)

      const refused = await b.sync.syncNow(opened)

      expect(refused).toMatchObject({ state: "error", lastError: { code: null } })
      expect(refused.lastError?.message).toMatch(new RegExp(`^${ENTRY_PATH} at ${theirs} is ${kind}, not a plain file, and the remote copy changed it`))
      expect(headOf(b, opened)).toBe(bHead)
      expect(entryAt(dir, b.env, "HEAD")).toBe(line)
      onDisk(path.join(dir, ...ENTRY_PATH.split("/")))
      expect(await b.git.status(dir)).toMatchObject({ clean: true })
      expect(b.imports).toHaveLength(imports)
      expect(remoteHead(sandbox, remote.dir)).toBe(theirs)

      // The way out is on the remote: once it drops the entry, the next sync merges.
      const removed = pushEntryFromElsewhere(sandbox, remote, null, `Remove ${kind}`)
      expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })
      expect((await headCommitOf(b, opened)).parents).toEqual([bHead, removed])
      expect(entryAt(dir, b.env, "HEAD")).toBe("")
    })
  })
})

/** An upload as a host's web page makes one: the exact bytes and mode, whatever `.gitattributes` says. */
function upload({ sandbox, remote }: SharedPair, files: Record<string, Buffer | string>, executable: readonly string[] = [], removed: readonly string[] = []): void {
  const clone = fs.mkdtempSync(path.join(sandbox.root, "upload-"))
  rawGit(sandbox.root, sandbox.env, "clone", remote.url, clone)
  fs.writeFileSync(path.join(clone, ".git", "info", "attributes"), "* -text\n")
  if (removed.length > 0) rawGit(clone, sandbox.env, "rm", "-r", "-q", "--", ...removed)
  for (const [name, bytes] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(clone, name)), { recursive: true })
    fs.writeFileSync(path.join(clone, name), bytes)
  }
  rawGit(clone, sandbox.env, "add", "-A")
  for (const name of executable) rawGit(clone, sandbox.env, "update-index", "--chmod=+x", name)
  rawGit(clone, sandbox.env, "-c", "user.name=U", "-c", "user.email=u@example.invalid", "commit", "-m", "upload")
  rawGit(clone, sandbox.env, "push", "origin", "main")
}

/** A PNG's header, which holds a CRLF, and bytes no text decoder can carry. */
const png = (tag: number): Buffer => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, tag, 0xff, 0x80, 0x0d, 0x0a])

/** The mode and blob id of `name` on the remote's main branch, and the id git gives `bytes` as they are. */
const onRemote = ({ sandbox, remote }: SharedPair, name: string): string => rawGit(remote.dir, sandbox.env, "ls-tree", "main", "--", name).split("\t")[0]!
const entryOf = ({ sandbox }: SharedPair, bytes: Buffer, mode = "100644"): string => {
  const file = path.join(sandbox.root, "hashed")
  fs.writeFileSync(file, bytes)
  return `${mode} blob ${rawGit(sandbox.root, sandbox.env, "hash-object", "--no-filters", file).trim()}`
}

describe("a binary file in the repository", () => {
  it("keeps its bytes and mode through a commit and a merge", async () => {
    const pair = await sharedPair()
    const { a, b, workspaceId, opened } = pair
    upload(pair, { "logo.png": png(1) })
    await a.sync.syncNow(workspaceId)
    await b.sync.syncNow(opened)
    a.repositories.workflows.create({ workspaceId, name: "After the logo" })
    await a.sync.syncNow(workspaceId)
    expect(onRemote(pair, "logo.png")).toBe(entryOf(pair, png(1)))

    b.repositories.workflows.create({ workspaceId: opened, name: "Both sides" })
    expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })
    await a.sync.syncNow(workspaceId)
    upload(pair, { "logo.png": png(2) }, ["logo.png"])
    a.repositories.workflows.create({ workspaceId, name: "While the logo changed" })
    expect(await a.sync.syncNow(workspaceId)).toMatchObject({ state: "idle", lastError: null })
    expect(onRemote(pair, "logo.png")).toBe(entryOf(pair, png(2), "100755"))
  })

  it("is a whole-file conflict when both sides changed it, described rather than shown", async () => {
    const pair = await sharedPair()
    const { b, opened } = pair
    upload(pair, { "logo.png": png(1), "README.md": "one\n" })
    await b.sync.syncNow(opened)
    upload(pair, { "logo.png": png(2), "README.md": "theirs\n" })
    fs.writeFileSync(path.join(dirOf(b, opened), "logo.png"), png(3))
    fs.writeFileSync(path.join(dirOf(b, opened), "README.md"), "ours\n")

    expect(await b.sync.syncNow(opened)).toMatchObject({ state: "merging" })
    const { conflicts } = await b.sync.mergeState(opened)
    expect(conflicts.find(({ path: at, name }) => at === "" && name === "README.md")).toMatchObject({ ours: "ours\n", theirs: "theirs\n" })
    const logo = conflicts.find(({ name }) => name === "logo.png")!
    expect(logo.ours).toMatch(/^Binary file, 16 bytes \([0-9a-f]{8}\)$/)
    expect(logo.theirs).not.toBe(logo.ours)
    // Its description is not its content: only a copy can be picked.
    expect(logo.opaque).toBe(true)
    const typed = [{ recordId: logo.recordId, path: logo.path, value: logo.ours as string }]
    await expect(b.sync.mergeState(opened, typed)).rejects.toThrow(/logo\.png/)

    const picks = conflicts.map((conflict) => ({ recordId: conflict.recordId, path: conflict.path, side: "ours" as const }))
    expect(await b.sync.resolveMerge(opened, picks)).toMatchObject({ state: "idle" })
    expect(onRemote(pair, "logo.png")).toBe(entryOf(pair, png(3)))
  })

  it("merges a file that became a folder, the reverse, and a change of letter case", async () => {
    const pair = await sharedPair()
    const { b, sandbox, remote, opened } = pair
    upload(pair, { "docs": "a file\n", "notes/one.md": "one\n", "logo.png": png(1), "icon.png": png(2) })
    await b.sync.syncNow(opened)
    upload(pair, { "docs/index.md": "a folder\n", "notes": "a file now\n", "Logo.png": png(1) }, [], ["docs", "notes/one.md", "logo.png"])
    fs.renameSync(path.join(dirOf(b, opened), "icon.png"), path.join(dirOf(b, opened), "Icon.png"))
    rawGit(dirOf(b, opened), sandbox.env, "mv", "-f", "icon.png", "Icon.png")
    b.repositories.workflows.create({ workspaceId: opened, name: "Mine" })

    expect(await b.sync.syncNow(opened)).toMatchObject({ state: "idle", lastError: null })
    const files = rawGit(remote.dir, sandbox.env, "ls-tree", "-r", "--name-only", "main").split("\n")
    expect(files.filter((file) => /docs|notes|logo|icon/i.test(file)).sort()).toEqual(["Icon.png", "Logo.png", "docs/index.md", "notes"])
  })
})

describe("a repository holding an older build's own files", () => {
  const old = { ".gitattributes": "* text eol=lf\n", ".apiweave/format.json": '{"format":"apiweave-workspace","version":3}\n' }

  it("is not committed to for them alone, and they travel with the next commit", async () => {
    const pair = await sharedPair()
    const { a, sandbox, remote, workspaceId } = pair
    upload(pair, { ...old, "logo.png": png(1) })
    const theirs = remoteHead(sandbox, remote.dir)

    expect(await a.sync.syncNow(workspaceId)).toMatchObject({ state: "idle", uncommitted: false })
    await a.sync.setMode(workspaceId, "manual")
    await a.restart()
    await a.sync.start()
    await a.sync.settled()
    expect(await a.sync.status(workspaceId)).toMatchObject({ uncommitted: false, outgoing: 0 })
    await a.sync.syncNow(workspaceId)
    expect(remoteHead(sandbox, remote.dir)).toBe(theirs)

    a.repositories.workflows.create({ workspaceId, name: "Real work" })
    await a.sync.syncNow(workspaceId)
    expect(rawGit(remote.dir, sandbox.env, "show", "main:.gitattributes")).toBe("* text=auto eol=lf\n")
    expect(onRemote(pair, "logo.png")).toBe(entryOf(pair, png(1)))
  })
})

