// fallow-ignore-file code-duplication -- a pure types module: its interfaces are runs of `readonly field: type` lines by nature, and the run shared with an unrelated repository interface is suffix-array coincidence, not behaviour to extract.
import type { GitIdentity } from "@shared/types/GitIdentity"

export type GitCommand =
  | "version"
  | "init"
  | "status"
  | "add"
  | "commit"
  | "revParse"
  | "mergeBase"
  | "forEachRef"
  | "show"
  | "fetch"
  | "push"
  | "clone"
  | "remote"
  | "mergeAbort"
  | "mergeFastForward"
  | "mergeNoCommit"
  | "resetHard"
  | "checkout"
  | "revList"
  | "log"
  | "lsTree"
  | "lsFiles"
  | "checkIgnore"
  | "catFile"
  | "clean"
  | "config"
  | "lsRemote"
  | "updateRef"

export type { GitIdentity }

/** What `for-each-ref` said of a clone's branches. */
export interface GitRefTips {
  /** Full ref name to commit id. */
  readonly tips: ReadonlyMap<string, string>
  /** git complained while listing, so a branch may be missing. */
  readonly damaged: boolean
}

export interface GitVersion {
  /** The text after `git version `, e.g. `2.55.0.windows.4` or `2.39.5 (Apple Git-154)`. */
  readonly raw: string
  readonly major: number
  readonly minor: number
  readonly patch: number
}

export type GitStatusEntryKind = "changed" | "renamed" | "unmerged" | "untracked"

export interface GitStatusEntry {
  readonly kind: GitStatusEntryKind
  readonly path: string
  /** The path before the rename; set only for `renamed`. */
  readonly origPath: string | undefined
  /** Porcelain `X` column: the index state, `.` when unchanged, `?` when untracked. */
  readonly index: string
  /** Porcelain `Y` column: the working-tree state, `.` when unchanged, `?` when untracked. */
  readonly worktree: string
}

export interface GitStatus {
  /** Undefined while HEAD is detached. */
  readonly branch: string | undefined
  /** The commit HEAD points at; undefined before the first commit. */
  readonly oid: string | undefined
  readonly upstream: string | undefined
  readonly ahead: number
  readonly behind: number
  readonly entries: readonly GitStatusEntry[]
  readonly clean: boolean
}

/** One file of a commit's tree: its path, and the id of the blob that holds its bytes. */
export interface GitTreeEntry {
  readonly path: string
  readonly oid: string
}

/** An ignore rule: the file that holds it, as git names it, and the line it is on. */
export interface GitIgnoreRule {
  readonly source: string
  readonly line: number
  readonly pattern: string
}

/**
 * One entry of a recursive `ls-tree -l`, whatever it is: a file, a symbolic
 * link or a submodule's commit, told apart by `mode` and `type`, with the size
 * git reports for a blob — so a reader can refuse what is not a plain file, and
 * an oversized tree, before reading it.
 */
export interface GitTreeListing extends GitTreeEntry {
  /** `100644` or `100755` for a file, `120000` for a symbolic link, `160000` for a submodule. */
  readonly mode: string
  /** `blob`, or `commit` for a submodule. */
  readonly type: string
  /** Zero for what is not a blob, which git gives no size. */
  readonly size: number
}

/** A commit's tree as a merge reads it: every plain file's text, and what is not a plain file as the entry git lists, never read. */
export interface GitTreeContents {
  /** Each file's text; its mode and blob id instead where {@link GitTreeLimits.readsText} declined it. */
  readonly files: ReadonlyMap<string, string>
  /** The entries behind those references. */
  readonly unread: ReadonlyMap<string, GitTreeListing>
  /** Symbolic links and submodules, by path. */
  readonly otherEntries: ReadonlyMap<string, GitTreeListing>
}

/** The most a committed tree may hold before it is refused unread: the same caps the checkout walk enforces. */
export interface GitTreeLimits {
  /** Which files to read; the others are listed only, and the byte caps do not count them. All of them when unset. */
  readonly readsText?: (path: string) => boolean
  /** At most this many files. */
  readonly maxFiles: number
  /** At most this many bytes in total. */
  readonly maxTotalBytes: number
  /** At most this many bytes in one file. */
  readonly maxFileBytes: number
}

/** How two revisions stand apart: each side's commits the other does not reach. */
export interface GitAheadBehind {
  /** Commits the first revision has that the second does not. */
  readonly ahead: number
  /** Commits the second revision has that the first does not. */
  readonly behind: number
}

export interface GitLogOptions {
  /** A revision or range; defaults to `HEAD`. */
  readonly rev?: string
  readonly maxCount?: number
  /** Restrict the log to commits touching this path. */
  readonly path?: string
}

/**
 * A user name and token for one host, held in memory for the one git process
 * that needs it: never in argv, a file, the database or an error.
 */
export interface GitCredential {
  /** `https` for every real remote; `http` only for a test server on the loopback interface. */
  readonly protocol: "https" | "http"
  /** As git names it in the credential protocol: the host, and `:port` when the URL has one. */
  readonly host: string
  /** The URL the call reaches, as git resolves it: what a reset of URL-scoped settings is keyed on. */
  readonly url: string
  readonly username: string
  readonly password: string
}

/** A credential as `gh`/`glab` hand it over: for an account's host, before any call says which URL it will reach. */
export type GitAccountToken = Omit<GitCredential, "url">

/** What a call that reaches a remote — `fetch`, `push`, `clone` — may carry. */
export interface GitRemoteOptions {
  /** The only credential git may use for this call: every helper the user configured is set aside. Absent, theirs answer as always. */
  readonly credential?: GitCredential | undefined
}

export interface GitServiceOptions {
  /** Aborting ends the calls that wait for a remote, and any made later. */
  readonly stop?: AbortSignal | undefined
  /** An empty directory handed to `core.hooksPath`, so no hook ever runs. The caller owns it. */
  readonly hooksDir: string
  /** The git executable; defaults to `git`, resolved through the child's PATH. */
  readonly gitPath?: string
  /** The environment git inherits; defaults to `process.env` as of construction. */
  readonly env?: NodeJS.ProcessEnv
  /** Picks the install link in {@link GitNotInstalledError}; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** The author and committer of `commit`, for a machine with no `user.name`/`user.email`. */
  readonly identity?: GitIdentity
  /** Per-command timeouts in milliseconds, replacing the defaults. */
  readonly timeouts?: Partial<Record<GitCommand, number>>
}

export interface GitLogEntry {
  readonly sha: string
  readonly parents: readonly string[]
  readonly authorName: string
  readonly authorEmail: string
  /** Strict ISO 8601, as `%aI` prints it. */
  readonly authorDate: string
  readonly subject: string
  /** As git stores it, trailing newline and blank lines included. */
  readonly body: string
}
