import { mkdir, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import { resolveExecutable } from "../agents/executable"
import { ValidationError } from "../ipc/errors"
import { assertObjectId, assertRefName, assertRevision, assertSafeRemoteUrl } from "./git_arguments"
import { gitFailure } from "./git_classify"
import {
  GitCancelledError,
  GitCommandError,
  GitInvalidArgumentError,
  GitNotARepositoryError,
  GitNotInstalledError,
  GitTimeoutError,
  failureDetails,
  gitInstallUrl,
  type GitError,
  type GitFailureDetails,
} from "./git_errors"
import {
  LOG_FORMAT,
  parseAheadBehind,
  parseBlobBatch,
  parseBranches,
  parseCommitCount,
  parseIgnoreRules,
  parseIndexEntries,
  parseLog,
  parseRemoteHeads,
  parseStatus,
  parseTreeEntries,
  parseTreeListings,
  parseVersion,
} from "./git_parse"
import { blobRef } from "./opaque_files"
import {
  credentialConfigArgs,
  credentialEnvironment,
  credentialSecrets,
  execGit,
  gitConfigArgs,
  gitEnvironment,
  isNetworkCommand,
  PROGRAM_NOT_FOUND,
  timeoutFor,
  type GitExecOptions,
  type GitExecOutcome,
} from "./git_process"
import type {
  GitAheadBehind,
  GitCommand,
  GitCredential,
  GitIdentity,
  GitIgnoreRule,
  GitLogEntry,
  GitLogOptions,
  GitRefTips,
  GitRemoteOptions,
  GitServiceOptions,
  GitStatus,
  GitTreeContents,
  GitTreeEntry,
  GitTreeLimits,
  GitTreeListing,
  GitVersion,
} from "./git_types"
import type { GitBranchList } from "@shared/types/GitBranchList"
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch"

/** A `cat-file --batch` at most this large stays well inside the process output cap; the caps keep the whole tree below 100 MB. */
const TREE_BATCH_BYTES = 32 * 1024 * 1024
const TREE_BATCH_FILES = 512

const NOTHING_TO_COMMIT = /nothing (?:added )?to commit|no changes added to commit/i
const PATH_NOT_IN_REVISION = /does not exist in|exists on disk, but not in/i
const NO_COMMITS_YET = /does not have any commits yet|bad revision 'HEAD'/i

function isFailure(error: unknown, test: (error: GitCommandError) => boolean): boolean {
  return error instanceof GitCommandError && test(error)
}

/** `rev-parse --verify --quiet` and `merge-base` say "no such thing" by exiting 1 without a word. */
function isSilentExit(error: GitCommandError): boolean {
  return error.details.exitCode === 1 && error.details.stderr.trim() === ""
}

/** git refuses an ident with angle brackets or a line break in it, and one that is empty after trimming. */
function checkedIdentityField(field: "name" | "email", value: string): string {
  const trimmed = value.trim()
  if (trimmed === "" || /[<>\r\n\0]/.test(trimmed)) {
    throw new GitInvalidArgumentError(`a commit author's ${field} must be non-empty, on one line, without '<' or '>'`)
  }
  return trimmed
}

/** What a parser made of git's output, or the failure that output is when it made nothing. */
function parsedOrFailure<T>(command: string, args: readonly string[], parsed: T | undefined): T {
  if (parsed === undefined) {
    throw new GitCommandError(`unexpected output from git ${command}`, failureDetails(args, 0, "", ""))
  }
  return parsed
}

async function isDirectory(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory()
  } catch {
    return false
  }
}

/**
 * The lock files a killed `fetch` cannot clean up after itself. Each one left
 * makes a later fetch fail on it. `packed-refs.new` is a lock too: it is
 * created exclusively.
 */
async function removeFetchLocks(repoDir: string, remote: string): Promise<void> {
  const gitDir = path.join(repoDir, ".git")
  const refs = path.join(gitDir, "refs", "remotes", remote)
  // A fetch stopped before its first ref has no folder to look in.
  const names = await readdir(refs, { recursive: true }).catch((): string[] => [])
  const stale = [
    ...names.filter((name) => name.endsWith(".lock")).map((name) => path.join(refs, name)),
    ...["packed-refs.lock", "packed-refs.new"].map((name) => path.join(gitDir, name)),
  ]
  await Promise.all(stale.map((file) => rm(file, { force: true })))
}

/** The modes of a plain file: a regular one and an executable one. */
const FILE_MODES: ReadonlySet<string> = new Set(["100644", "100755"])

/** Refused, with {@link ValidationError}, when the files to be read are over a cap, by the sizes git listed. */
function assertWithinByteLimits(entries: readonly GitTreeListing[], rev: string, limits: GitTreeLimits): void {
  let totalBytes = 0
  for (const entry of entries) {
    if (entry.size > limits.maxFileBytes) {
      throw new ValidationError(`${entry.path} at ${rev} is ${entry.size} bytes; at most ${limits.maxFileBytes} are read from one file`)
    }
    totalBytes += entry.size
    if (totalBytes > limits.maxTotalBytes) {
      throw new ValidationError(
        `${entry.path} pushes the tree at ${rev} over its ${limits.maxTotalBytes}-byte limit (${totalBytes} bytes in total); at most ${limits.maxTotalBytes} are read`,
      )
    }
  }
}

/** Split tree entries into batches a `cat-file` can hold: by file count and by the blobs' own sizes. */
function batchesBySize(entries: readonly GitTreeListing[]): GitTreeListing[][] {
  const batches: GitTreeListing[][] = []
  let batch: GitTreeListing[] = []
  let bytes = 0
  for (const entry of entries) {
    if (batch.length > 0 && (batch.length >= TREE_BATCH_FILES || bytes + entry.size > TREE_BATCH_BYTES)) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(entry)
    bytes += entry.size
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

/**
 * Git through `execFile`, with no shell. Every invocation carries the
 * configuration and environment of {@link gitConfigArgs} and
 * {@link gitEnvironment}; positional arguments follow a `--`, or, for
 * revisions, are checked not to be options. Electron-free: everything it
 * depends on arrives through the options.
 *
 * What is disabled is what a *repository* controls: hooks (`core.hooksPath`
 * points at an empty directory), `fsmonitor`, `core.autocrlf`, the `ext::`
 * transport, and git's own interactive prompts (`GIT_TERMINAL_PROMPT=0`,
 * `credential.interactive=auto`). A cloned repository therefore cannot make
 * this service run anything of its own.
 *
 * What is deliberately inherited is the *user's* authentication: their ssh
 * configuration and their credential helper. Those are how this app
 * authenticates, so no `GIT_SSH_COMMAND` or `core.sshCommand` is set here —
 * forcing one would shadow the user's own and break their remotes. A helper
 * that hangs is bounded by the per-command timeout, which kills the tree.
 *
 * The one exception is a `fetch`, `push` or `clone` handed a `credential`
 * (a workspace bound to a `gh`/`glab` account): that call alone sets every
 * configured helper aside and answers with the credential instead
 * ({@link credentialConfigArgs}). SSH and every other call are untouched.
 */
export class GitService {
  private readonly gitPath: string | undefined
  private readonly searchEnv: NodeJS.ProcessEnv
  private readonly env: NodeJS.ProcessEnv
  private readonly configArgs: readonly string[]
  private readonly installUrl: string
  private readonly platform: NodeJS.Platform
  private readonly identity: GitIdentity | undefined
  private readonly timeouts: Partial<Record<GitCommand, number>>
  private readonly stop: AbortSignal | undefined

  constructor(options: GitServiceOptions) {
    this.gitPath = options.gitPath
    this.searchEnv = options.env ?? process.env
    this.env = gitEnvironment(options.env ?? process.env)
    this.configArgs = gitConfigArgs(options.hooksDir)
    this.platform = options.platform ?? process.platform
    this.installUrl = gitInstallUrl(this.platform)
    this.identity = options.identity
    this.timeouts = options.timeouts ?? {}
    this.stop = options.stop
  }

  /** Throws {@link GitNotInstalledError} when git is absent; on macOS the command-line-tools stub counts as absent until `git version` works. */
  async version(): Promise<GitVersion> {
    const stdout = await this.run("version", ["version"])
    const version = parseVersion(stdout)
    if (version === undefined) {
      throw new GitCommandError(`unexpected output from git version: ${stdout.trim()}`, failureDetails(["version"], 0, stdout, ""))
    }
    return version
  }

  async init(directory: string, options: { readonly initialBranch?: string } = {}): Promise<void> {
    const branch = options.initialBranch
    if (branch !== undefined) {
      assertRefName(branch)
    }
    await mkdir(directory, { recursive: true })
    await this.run("init", branch === undefined ? ["init"] : ["init", `--initial-branch=${branch}`], directory)
  }

  async status(repoDir: string): Promise<GitStatus> {
    const stdout = await this.run(
      "status",
      ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
      repoDir,
    )
    return parseStatus(stdout)
  }

  /** Every file the index holds, by path, with its blob: one process, however many there are. */
  async listIndex(repoDir: string): Promise<GitTreeEntry[]> {
    const args = ["ls-files", "--stage", "-z"]
    return parsedOrFailure("ls-files", args, parseIndexEntries(await this.run("lsFiles", args, repoDir)))
  }

  /** The ignore rule that keeps each of `paths` out of `add`, for those one does; none when git cannot say. */
  async ignoreRules(repoDir: string, paths: readonly string[]): Promise<Map<string, GitIgnoreRule>> {
    const outcome = await this.start([...this.configArgs, "check-ignore", "-v", "-z", "--stdin"], {
      cwd: repoDir,
      // The one command that refuses the literal pathspecs every other one runs with.
      env: { ...this.env, GIT_LITERAL_PATHSPECS: "0" },
      timeoutMs: timeoutFor("checkIgnore", this.timeouts),
      input: paths.map((relative) => `${relative}\0`).join(""),
    })
    return parseIgnoreRules(outcome.stdout)
  }

  /** Stage the paths, deletions included. Pass `["."]` for everything. */
  async add(repoDir: string, paths: readonly string[]): Promise<void> {
    if (paths.length === 0) {
      throw new GitInvalidArgumentError("add needs at least one path")
    }
    await this.run("add", ["add", "--all", "--", ...paths], repoDir)
  }

  /** The new commit's sha, or undefined when there was nothing to commit. */
  async commit(
    repoDir: string,
    message: string,
    options: { readonly allowEmpty?: boolean } = {},
  ): Promise<string | undefined> {
    const args = [...this.identityArgs(), "commit", "--no-gpg-sign"]
    if (options.allowEmpty === true) {
      args.push("--allow-empty")
    }
    try {
      await this.run("commit", [...args, "-m", message], repoDir)
    } catch (error) {
      // "Nothing to commit" is printed on stdout, with exit 1.
      if (isFailure(error, (failure) => NOTHING_TO_COMMIT.test(failure.details.stdout))) {
        return undefined
      }
      throw error
    }
    return this.revParse(repoDir, "HEAD")
  }

  /**
   * The full sha `rev` names, or undefined when it names nothing (an unborn HEAD
   * included). A ref written in full, `refs/…`, is that ref or nothing.
   */
  async revParse(repoDir: string, rev: string): Promise<string | undefined> {
    assertRevision(rev)
    // For a ref that is not there, rev-parse takes a tag or branch that is called by that whole text.
    if (rev.startsWith("refs/") && (await this.runOptional("revParse", ["show-ref", "--verify", "--quiet", rev], repoDir)) === undefined) return undefined
    return this.runOptional("revParse", ["rev-parse", "--verify", "--quiet", rev], repoDir)
  }

  /** A commit of `tree` on `parents`, in that order, made without touching the index or the working tree. */
  async commitTree(repoDir: string, tree: string, parents: readonly string[], message: string): Promise<string> {
    assertObjectId(tree)
    parents.forEach(assertObjectId)
    const args = [...this.identityArgs(), "commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-m", message]
    return (await this.run("commit", args, repoDir)).trim()
  }

  /**
   * Put `oid` on the remote's `branch`, or with null delete it. A deletion goes
   * through only while the branch is still at `expected`.
   */
  async pushRef(
    repoDir: string,
    remote: string,
    branch: string,
    oid: string | null,
    options: GitRemoteOptions & { readonly expected?: string; readonly signal?: AbortSignal | undefined } = {},
  ): Promise<void> {
    assertRefName(remote)
    assertRefName(branch)
    if (oid !== null) assertObjectId(oid)
    const ref = `refs/heads/${branch}`
    const lease = options.expected === undefined ? [] : [`--force-with-lease=${ref}:${options.expected}`]
    await this.run("push", ["push", ...lease, "--", remote, `${oid ?? ""}:${ref}`], repoDir, undefined, options.credential, options.signal)
  }

  /** How many commits the `revs` reach that `from` does not. */
  async countMissing(repoDir: string, revs: readonly string[], from: string): Promise<number> {
    revs.forEach(assertRevision)
    assertRevision(from)
    return this.revList(repoDir, ["rev-list", "--count", ...revs, "--not", from, "--"], parseCommitCount)
  }

  /** The commits on `rev`'s own line: each one's first parent, back to the start. */
  async firstParentLine(repoDir: string, rev: string): Promise<Set<string>> {
    assertRevision(rev)
    const output = await this.run("revList", ["rev-list", "--first-parent", rev, "--"], repoDir)
    return new Set(output.split(/\r?\n/).filter((line) => line !== ""))
  }

  /** The best common ancestor, or undefined when the histories are unrelated. */
  async mergeBase(repoDir: string, a: string, b: string): Promise<string | undefined> {
    assertRevision(a)
    assertRevision(b)
    return this.runOptional("mergeBase", ["merge-base", a, b], repoDir)
  }

  /**
   * How many commits each side holds that the other does not, in one
   * invocation: `ahead` counts `local`'s commits, `behind` counts `other`'s.
   * Zeros when either revision names nothing — an unborn HEAD, or a branch the
   * remote has not got yet — because git's `--ignore-missing` drops it from
   * the comparison rather than failing.
   */
  async countAheadBehind(repoDir: string, local: string, other: string): Promise<GitAheadBehind> {
    assertRevision(local)
    assertRevision(other)
    return this.revList(repoDir, ["rev-list", "--left-right", "--count", "--ignore-missing", `${local}...${other}`, "--"], parseAheadBehind)
  }

  /**
   * How many commits `rev` reaches that no branch fetched from `remote` does.
   * The caller checks that `rev` names something first: `rev-list` fails on an
   * unborn HEAD rather than counting zero for it.
   */
  async countUnpushed(repoDir: string, rev: string, remote: string): Promise<number> {
    assertRevision(rev)
    assertRefName(remote)
    return this.revList(repoDir, ["rev-list", "--count", rev, "--not", `--remotes=${remote}`, "--"], parseCommitCount)
  }

  /** A `git rev-list` whose output `parse` must accept: anything else is a failure, not a count. */
  private async revList<T>(repoDir: string, args: string[], parse: (output: string) => T | undefined): Promise<T> {
    const stdout = await this.run("revList", args, repoDir)
    const parsed = parse(stdout)
    if (parsed === undefined) {
      throw new GitCommandError(`unexpected output from git rev-list: ${stdout.trim()}`, failureDetails(args, 0, stdout, ""))
    }
    return parsed
  }

  /** One branch fetched from `remote` (`refs/remotes/<remote>/…`), or undefined when it has none: what tells an empty remote from one with other branches. */
  async firstRemoteRef(repoDir: string, remote: string): Promise<string | undefined> {
    assertRefName(remote)
    const ref = await this.run(
      "forEachRef",
      ["for-each-ref", "--count=1", "--format=%(refname)", `refs/remotes/${remote}/`],
      repoDir,
    )
    return ref.trim() === "" ? undefined : ref.trim()
  }

  /**
   * Every branch of `url` and the branch its HEAD names, from one
   * `git ls-remote --symref`. The remote is asked, not a clone, so it works
   * before the first clone. `credential` reaches the remote as a bound
   * account, as `clone` does.
   */
  async listRemoteHeads(url: string, options: GitRemoteOptions & { readonly signal?: AbortSignal | undefined } = {}): Promise<GitBranchList> {
    assertSafeRemoteUrl(url)
    const args = ["ls-remote", "--symref", "--", url]
    return parseRemoteHeads(await this.run("lsRemote", args, undefined, undefined, options.credential, options.signal))
  }

  /**
   * The branches this clone holds itself and those of `remote` it already
   * knows (`refs/remotes/<remote>/<name>`, where `HEAD` is not a branch),
   * sorted by name, without a network call. One process however many branches
   * there are.
   */
  async branches(repoDir: string, remote: string): Promise<WorkspaceBranch[]> {
    assertRefName(remote)
    const format = "--format=%(refname)%00%(authorname)%00%(committerdate:unix)"
    const output = await this.run("forEachRef", ["for-each-ref", format, "refs/heads/", `refs/remotes/${remote}/`], repoDir)
    return parseBranches(output, remote)
  }

  /**
   * The commit of each branch this clone holds and of each it knows on
   * `remote`, by full ref name as stored. Read this way, not by name, because
   * where letter case does not count a name can resolve to another branch's
   * file. `damaged`: git complained, so a branch may be missing.
   */
  async refTips(repoDir: string, remote: string): Promise<GitRefTips> {
    assertRefName(remote)
    let complaints = ""
    const args = ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads/", `refs/remotes/${remote}/`]
    // A ref git cannot read is skipped with a warning and exit code 0.
    const output = await this.run("forEachRef", args, repoDir, undefined, undefined, undefined, (text) => {
      complaints += text
    })
    const tips = new Map<string, string>()
    for (const line of output.split(/\r?\n/)) {
      const [oid, ref] = line.split(" ")
      if (oid !== undefined && ref !== undefined) tips.set(ref, oid)
    }
    return { tips, damaged: complaints.trim() !== "" }
  }

  /** Delete `branch`, only if it is still at `tip`; git checks that and deletes in one step. */
  async deleteBranch(repoDir: string, branch: string, tip: string): Promise<void> {
    assertRefName(branch)
    assertObjectId(tip)
    await this.run("updateRef", ["update-ref", "-d", `refs/heads/${branch}`, tip], repoDir)
  }

  /** The branch `remote`'s HEAD named when it was cloned, or undefined when the clone does not know. */
  async remoteDefaultBranch(repoDir: string, remote: string): Promise<string | undefined> {
    assertRefName(remote)
    const prefix = `refs/remotes/${remote}/`
    const target = (await this.run("forEachRef", ["for-each-ref", "--format=%(symref)", `${prefix}HEAD`], repoDir)).trim()
    return target.startsWith(prefix) ? target.slice(prefix.length) : undefined
  }

  /**
   * Check out `branch`, resetting it to `startPoint` (`-B`): a target branch
   * that already exists locally moves rather than being refused. `--force`,
   * because the clone is the app's own and holds no edits by then, yet git can
   * take a binary file with CRLF bytes for an edited one.
   */
  async checkout(repoDir: string, branch: string, startPoint: string): Promise<void> {
    assertRefName(branch)
    assertRevision(startPoint)
    await this.run("checkout", ["checkout", "--force", "-B", branch, startPoint, "--"], repoDir)
  }

  /** The file as stored at `rev` (`git show <rev>:<path>`), or undefined when `rev` has no such path. */
  async show(repoDir: string, rev: string, filePath: string): Promise<string | undefined> {
    assertRevision(rev)
    try {
      return await this.run("show", ["show", `${rev}:${filePath}`], repoDir)
    } catch (error) {
      if (isFailure(error, (failure) => PATH_NOT_IN_REVISION.test(failure.details.stderr))) {
        return undefined
      }
      throw error
    }
  }

  /**
   * The files `rev`'s tree holds under `paths`, recursively, with the id of the
   * blob behind each. A revision that names nothing — an unborn HEAD — is git's
   * own failure: the caller asks `revParse` first.
   */
  async lsTree(repoDir: string, rev: string, paths: readonly string[]): Promise<GitTreeEntry[]> {
    assertRevision(rev)
    if (paths.length === 0) {
      throw new GitInvalidArgumentError("ls-tree needs at least one path")
    }
    const args = ["ls-tree", "-r", "-z", rev, "--", ...paths]
    return parsedOrFailure("ls-tree", args, parseTreeEntries(await this.run("lsTree", args, repoDir)))
  }

  /** Every entry of `rev`'s tree, links and submodules too, without reading any of them. */
  async listTree(repoDir: string, rev: string): Promise<GitTreeListing[]> {
    assertRevision(rev)
    const args = ["ls-tree", "-r", "-l", "-z", rev, "--", "."]
    return parsedOrFailure("ls-tree", args, parseTreeListings(await this.run("lsTree", args, repoDir)))
  }

  /**
   * The text of every blob in `oids`, by id, read by one `git cat-file --batch`
   * however many there are; an id the repository lacks maps to undefined. The
   * ids are checked before they reach git's stdin, and the output is capped
   * like `show`'s.
   */
  async readBlobs(repoDir: string, oids: readonly string[]): Promise<Map<string, string | undefined>> {
    const unique = [...new Set(oids)]
    for (const oid of unique) {
      assertObjectId(oid)
    }
    if (unique.length === 0) {
      return new Map()
    }
    const args = ["cat-file", "--batch"]
    const output = await this.run("catFile", args, repoDir, `${unique.join("\n")}\n`)
    return parsedOrFailure("cat-file", args, parseBlobBatch(output, unique))
  }

  /**
   * Every file of `rev`'s committed tree, path to text — what the working tree
   * would hold after checking it out, without touching the working tree. This
   * is how a merge reads the ancestor and both sides: the database is committed
   * first, so the committed tree is the truth about "ours", never the checkout.
   *
   * Only plain files are read. A symbolic link's blob is its target and a
   * submodule is another repository's commit: read as text, either would be
   * merged and written back as an ordinary file, so they come back unread, as
   * `otherEntries`, for the caller to carry or refuse as tree entries.
   *
   * `ls-tree -r -l` reports each blob's size, so the caps are enforced before a
   * byte is read: a tree over them is refused with {@link ValidationError}, the
   * same classified refusal the checkout walk gives. Blobs then arrive in
   * bounded batches — by count and by their own sizes — so one `cat-file` never
   * has to hold a tree the process cannot buffer.
   */
  async readTreeFiles(repoDir: string, rev: string, limits: GitTreeLimits): Promise<GitTreeContents> {
    const listed = await this.listTree(repoDir, rev)
    const isFile = (entry: GitTreeListing): boolean => entry.type === "blob" && FILE_MODES.has(entry.mode)
    const entries = listed.filter(isFile)
    const otherEntries = new Map(listed.filter((entry) => !isFile(entry)).map((entry) => [entry.path, entry]))
    if (entries.length > limits.maxFiles) {
      throw new ValidationError(`the tree at ${rev} holds ${entries.length} files; at most ${limits.maxFiles} are read`)
    }
    const read = limits.readsText === undefined ? entries : entries.filter((entry) => limits.readsText!(entry.path))
    assertWithinByteLimits(read, rev, limits)
    const files = new Map<string, string>()
    for (const batch of batchesBySize(read)) {
      const blobs = await this.readBlobs(repoDir, batch.map((entry) => entry.oid))
      for (const entry of batch) {
        const text = blobs.get(entry.oid)
        if (text === undefined) throw new GitCommandError(`the blob for ${entry.path} at ${rev} is missing`, failureDetails(["ls-tree", rev], 0, "", ""))
        files.set(entry.path, text)
      }
    }
    const unread = new Map<string, GitTreeListing>()
    for (const entry of entries) {
      if (files.has(entry.path)) continue
      files.set(entry.path, blobRef(entry))
      unread.set(blobRef(entry), entry)
    }
    return { files, unread, otherEntries }
  }

  /** The tree the index holds, stored. */
  async writeTree(repoDir: string): Promise<string> {
    return (await this.run("commit", ["write-tree"], repoDir)).trim()
  }

  /** Drop `paths` from the index, spelled as they are, whatever the disk holds there. */
  async removeFromIndex(repoDir: string, paths: readonly string[]): Promise<void> {
    await this.run("add", ["update-index", "--force-remove", "-z", "--stdin"], repoDir, paths.map((relative) => `${relative}\0`).join(""))
  }

  /** Put a blob at `path`, in the index and on disk, byte for byte and with its mode. */
  async checkoutBlob(repoDir: string, { path: relative, mode, oid }: GitTreeListing): Promise<void> {
    assertObjectId(oid)
    await this.run("add", ["update-index", "--add", "--replace", "--cacheinfo", `${mode},${oid},${relative}`], repoDir)
    await this.run("checkout", ["checkout-index", "--force", "--index", "--", relative], repoDir)
  }

  /** Delete the untracked files and folders under `paths`; tracked files and ignored ones stay. */
  async clean(repoDir: string, paths: readonly string[]): Promise<void> {
    if (paths.length === 0) {
      throw new GitInvalidArgumentError("clean needs at least one path")
    }
    await this.run("clean", ["clean", "-f", "-d", "-q", "--", ...paths], repoDir)
  }

  /**
   * No tags: nothing here reads one. With a `signal` the fetch can be stopped,
   * so it also starts no maintenance, which would go on by itself and hold
   * locks of its own. Pass one only while nothing else is writing to the
   * repository: on Windows, where the kill gives git no chance to tidy up, its
   * lock files are then removed, and only once the whole process tree is known
   * to be gone.
   * Elsewhere git removes them itself on the signal.
   */
  async fetch(repoDir: string, remote: string, options: GitRemoteOptions & { readonly signal?: AbortSignal | undefined } = {}): Promise<void> {
    assertRefName(remote)
    const { credential, signal } = options
    const noMaintenance = signal === undefined ? [] : ["-c", "maintenance.auto=false", "-c", "gc.auto=0"]
    const args = [...noMaintenance, "fetch", "--prune", "--no-tags", "--", remote]
    try {
      await this.run("fetch", args, repoDir, undefined, credential, signal)
    } catch (error) {
      if (error instanceof GitCancelledError && error.stopped && this.platform === "win32") await removeFetchLocks(repoDir, remote)
      throw error
    }
  }

  async push(
    repoDir: string,
    remote: string,
    branch: string,
    options: GitRemoteOptions & { readonly setUpstream?: boolean } = {},
  ): Promise<void> {
    assertRefName(remote)
    assertRefName(branch)
    const flags = options.setUpstream === true ? ["--set-upstream"] : []
    // Both sides in full, so that a branch's name is only ever read as its name.
    const ref = `refs/heads/${branch}`
    await this.run("push", ["push", ...flags, "--", remote, `${ref}:${ref}`], repoDir, undefined, options.credential)
  }

  /** Clone into `destination`, whose parent is created if missing. */
  async clone(url: string, destination: string, options: GitRemoteOptions & { readonly branch?: string } = {}): Promise<void> {
    assertSafeRemoteUrl(url)
    const branch = options.branch
    if (branch !== undefined) {
      assertRefName(branch)
    }
    const parent = path.dirname(destination)
    await mkdir(parent, { recursive: true })
    const flags = branch === undefined ? [] : [`--branch=${branch}`]
    await this.run("clone", ["clone", "--no-tags", ...flags, "--", url, path.basename(destination)], parent, undefined, options.credential)
  }

  /**
   * Every URL git will really reach for `remote` — to fetch, or with `push`
   * to push — with the user's `url.<base>.insteadOf` and `pushInsteadOf`
   * rules applied, which can turn an `https://` remote into an SSH one. All of
   * them: a `[remote "origin"]` url or pushurl in the user's own config adds
   * one ahead of the repository's, and a push goes to every one. Local: no
   * network.
   */
  async remoteUrls(repoDir: string, remote: string, options: { readonly push?: boolean } = {}): Promise<string[]> {
    assertRefName(remote)
    const flags = options.push === true ? ["--push", "--all"] : ["--all"]
    const output = await this.run("remote", ["remote", "get-url", ...flags, "--", remote], repoDir)
    return output.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
  }

  /**
   * The URL git fetches `origin` from, its first, as written in `configFile`, run from `cwd` with includes off:
   * nothing that file names is read or run, and no repository is opened.
   */
  async originUrl(configFile: string, cwd: string): Promise<string | undefined> {
    const urls = await this.runOptional("config", ["config", "--file", configFile, "--no-includes", "--get-all", "remote.origin.url"], cwd)
    return urls?.split(/\r?\n/)[0]
  }

  /** The URL git will really clone `url` from, `insteadOf` rules applied, run in `cwd`. Local: no network. */
  async resolvedUrl(url: string, cwd: string): Promise<string> {
    assertSafeRemoteUrl(url)
    return (await this.run("lsRemote", ["ls-remote", "--get-url", "--", url], cwd)).trim()
  }

  async remoteAdd(repoDir: string, name: string, url: string): Promise<void> {
    await this.remoteCommand(repoDir, "add", name, url)
  }

  async remoteSetUrl(repoDir: string, name: string, url: string): Promise<void> {
    await this.remoteCommand(repoDir, "set-url", name, url)
  }

  /** Drops the remote and the remote-tracking branches fetched from it. */
  async remoteRemove(repoDir: string, name: string): Promise<void> {
    await this.remoteCommand(repoDir, "remove", name)
  }

  /**
   * Make `identity` the author of this repository's commits, in its own
   * `.git/config` — the repository-local counterpart of the `identity` option,
   * for a machine whose git configuration names nobody.
   */
  async setIdentity(repoDir: string, identity: GitIdentity): Promise<void> {
    const name = checkedIdentityField("name", identity.name)
    const email = checkedIdentityField("email", identity.email)
    await this.run("config", ["config", "--local", "--", "user.name", name], repoDir)
    await this.run("config", ["config", "--local", "--", "user.email", email], repoDir)
  }

  async mergeAbort(repoDir: string): Promise<void> {
    await this.run("mergeAbort", ["merge", "--abort"], repoDir)
  }

  /**
   * Begin a merge of `rev` without touching the working tree or the index:
   * git records the second parent and leaves `MERGE_HEAD`, and the `ours`
   * strategy leaves the tree as it is. The caller writes the merged files over
   * the checkout and commits, which is what turns this into a real two-parent
   * merge commit. `git merge --abort` is the cancel.
   *
   * `allowUnrelated` adds `--allow-unrelated-histories`, for the merge of two
   * copies that share no ancestor: git refuses one by name otherwise, and a
   * two-parent commit is the way to combine them.
   */
  async mergeNoCommit(repoDir: string, rev: string, options: { readonly allowUnrelated?: boolean } = {}): Promise<void> {
    assertRevision(rev)
    const unrelated = options.allowUnrelated === true ? ["--allow-unrelated-histories"] : []
    // Identity, like `commit`: even without committing, git prepares the merge
    // commit and refuses a machine with no author configured.
    await this.run(
      "mergeNoCommit",
      [...this.identityArgs(), "merge", "--no-commit", "--no-ff", "-s", "ours", ...unrelated, rev, "--"],
      repoDir,
    )
  }

  /**
   * Fast-forward the checked-out branch to `rev`, leaving it otherwise alone:
   * a descendant moves the branch, an ancestor (or the same commit) is already
   * up to date, and a sibling is refused.
   */
  async mergeFastForward(repoDir: string, rev: string): Promise<void> {
    assertRevision(rev)
    await this.run("mergeFastForward", ["merge", "--ff-only", rev, "--"], repoDir)
  }

  /** Discard every local change and move the branch to `rev` (default `HEAD`). */
  async resetHard(repoDir: string, rev = "HEAD"): Promise<void> {
    assertRevision(rev)
    await this.run("resetHard", ["reset", "--hard", rev, "--"], repoDir)
  }

  /**
   * Newest first. An unborn branch has no history, not an error. A path is
   * taken literally, as every pathspec is (`GIT_LITERAL_PATHSPECS` in
   * `gitEnvironment`): a conflict can name a file such as `*.json`.
   */
  async log(repoDir: string, options: GitLogOptions = {}): Promise<GitLogEntry[]> {
    const rev = options.rev ?? "HEAD"
    assertRevision(rev)
    const args = ["log", "-z", `--format=${LOG_FORMAT}`]
    if (options.maxCount !== undefined) {
      args.push(`--max-count=${options.maxCount}`)
    }
    // Ended, so that a file of the revision's name is not read as one.
    args.push(rev, "--")
    if (options.path !== undefined) {
      args.push(options.path)
    }
    try {
      return parseLog(await this.run("log", args, repoDir))
    } catch (error) {
      if (isFailure(error, (failure) => NO_COMMITS_YET.test(failure.details.stderr))) {
        return []
      }
      throw error
    }
  }

  private async remoteCommand(repoDir: string, action: "add" | "set-url" | "remove", name: string, url?: string): Promise<void> {
    assertRefName(name)
    if (url !== undefined) {
      assertSafeRemoteUrl(url)
    }
    await this.run("remote", ["remote", action, "--", name, ...(url === undefined ? [] : [url])], repoDir)
  }

  private identityArgs(): string[] {
    return this.identity === undefined
      ? []
      : ["-c", `user.name=${this.identity.name}`, "-c", `user.email=${this.identity.email}`]
  }

  /** Start git by its full path, looked up each time so that one installed since is found. */
  private start(args: readonly string[], options: GitExecOptions): Promise<GitExecOutcome> {
    const file = this.gitPath ?? resolveExecutable(process.platform === "win32" ? "git.exe" : "git", this.searchEnv)
    return file === undefined ? Promise.resolve(PROGRAM_NOT_FOUND) : execGit(file, args, options)
  }

  /** Run and return trimmed stdout, or undefined for git's silent exit 1. */
  private async runOptional(command: GitCommand, args: readonly string[], cwd: string): Promise<string | undefined> {
    try {
      return (await this.run(command, args, cwd)).trim()
    } catch (error) {
      if (isFailure(error, isSilentExit)) {
        return undefined
      }
      throw error
    }
  }

  /**
   * With a `credential`, the call carries {@link credentialConfigArgs} and the
   * credential's values in its own environment ({@link credentialEnvironment}),
   * and only this one process sees either. Without one, nothing differs from
   * any other call: the user's own helpers answer.
   */
  private async run(
    command: GitCommand,
    args: readonly string[],
    cwd?: string,
    input?: string,
    credential?: GitCredential,
    signal?: AbortSignal,
    onStderr?: (text: string) => void,
  ): Promise<string> {
    const timeoutMs = timeoutFor(command, this.timeouts)
    const stop = isNetworkCommand(command) ? this.stop : undefined
    const ends = stop === undefined ? signal : AbortSignal.any(signal === undefined ? [stop] : [signal, stop])
    const outcome = await this.start(
      [...this.configArgs, ...(credential === undefined ? [] : credentialConfigArgs(credential)), ...args],
      { cwd, env: credential === undefined ? this.env : credentialEnvironment(this.env, credential), timeoutMs, input, signal: ends, onStderr, withChildren: stop !== undefined },
    )
    if (outcome.status === "exited" && outcome.exitCode === 0) {
      return outcome.stdout
    }
    throw await this.failureOf(command, args, cwd, timeoutMs, outcome, credential === undefined ? [] : credentialSecrets(credential))
  }

  private async failureOf(
    command: GitCommand,
    args: readonly string[],
    cwd: string | undefined,
    timeoutMs: number,
    outcome: GitExecOutcome,
    secrets: readonly string[],
  ): Promise<GitError> {
    const details = failureDetails(args, outcome.exitCode, outcome.stdout, outcome.stderr, secrets)
    if (outcome.status === "timeout") {
      return new GitTimeoutError(`git ${command} timed out after ${timeoutMs} ms`, details)
    }
    if (outcome.status === "cancelled") {
      return new GitCancelledError(`git ${command} was cancelled`, details, outcome.stopped === true)
    }
    if (outcome.status === "exited") {
      return gitFailure(command, details, this.installUrl)
    }
    return this.spawnFailure(outcome.errorCode, cwd, details)
  }

  /** `spawn` reports a missing working directory as ENOENT, exactly as it reports a missing binary. */
  private async spawnFailure(
    errorCode: string | undefined,
    cwd: string | undefined,
    details: GitFailureDetails,
  ): Promise<GitError> {
    if (errorCode !== "ENOENT") {
      return new GitCommandError(`could not start git: ${errorCode ?? "unknown error"}`, details)
    }
    if (cwd !== undefined && !(await isDirectory(cwd))) {
      return new GitNotARepositoryError(`not a git repository: ${cwd} does not exist`, details)
    }
    return new GitNotInstalledError(
      `git is not installed or not on PATH; install it from ${this.installUrl}`,
      details,
      this.installUrl,
    )
  }
}
