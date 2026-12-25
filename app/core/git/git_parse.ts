import type { GitBranchList } from "@shared/types/GitBranchList"
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch"
import type {
  GitAheadBehind,
  GitIgnoreRule,
  GitLogEntry,
  GitStatus,
  GitStatusEntry,
  GitStatusEntryKind,
  GitTreeEntry,
  GitTreeListing,
  GitVersion,
} from "./git_types"

/** `ls-remote --symref`: the line that names HEAD's branch, and one line per branch (tag lines are ignored). */
export function parseRemoteHeads(output: string): GitBranchList {
  const branches = new Set<string>()
  let defaultBranch: string | null = null
  for (const line of output.split(/\r?\n/)) {
    const symref = /^ref:\s+refs\/heads\/(\S+)\s+HEAD$/.exec(line.trim())
    if (symref !== null) {
      defaultBranch = symref[1] ?? null
      continue
    }
    const head = /^[0-9a-f]+\s+refs\/heads\/(\S+)$/.exec(line.trim())
    if (head?.[1] !== undefined) branches.add(head[1])
  }
  return { branches: [...branches].sort(), defaultBranch }
}

export function parseVersion(output: string): GitVersion | undefined {
  const match = /^git version ((\d+)\.(\d+)(?:\.(\d+))?.*)$/m.exec(output)
  if (match === null) {
    return undefined
  }
  const [, raw = "", major = "0", minor = "0", patch = "0"] = match
  return { raw: raw.trim(), major: Number(major), minor: Number(minor), patch: Number(patch) }
}

// `1 XY sub mH mI mW hH hI path` / `2 XY sub mH mI mW hH hI Xscore path` / `u XY sub m1 m2 m3 mW h1 h2 h3 path`.
// Paths are the last field, taken whole: with -z they are verbatim and may hold spaces or newlines.
const CHANGED = /^1 (\S)(\S) \S+ \d+ \d+ \d+ \w+ \w+ ([\s\S]*)$/
const RENAMED = /^2 (\S)(\S) \S+ \d+ \d+ \d+ \w+ \w+ \S+ ([\s\S]*)$/
const UNMERGED = /^u (\S)(\S) \S+ \d+ \d+ \d+ \d+ \w+ \w+ \w+ ([\s\S]*)$/

interface StatusBuilder {
  branch: string | undefined
  oid: string | undefined
  upstream: string | undefined
  ahead: number
  behind: number
  entries: GitStatusEntry[]
}

function entryFrom(
  kind: GitStatusEntryKind,
  match: RegExpExecArray,
  origPath: string | undefined,
): GitStatusEntry {
  const [, index = ".", worktree = ".", path = ""] = match
  return { kind, path, origPath, index, worktree }
}

/** A rename's original path is the record after it, which the caller then skips. */
function parseEntry(record: string, next: string | undefined): GitStatusEntry | undefined {
  const changed = CHANGED.exec(record)
  if (changed !== null) {
    return entryFrom("changed", changed, undefined)
  }
  const renamed = RENAMED.exec(record)
  if (renamed !== null) {
    return entryFrom("renamed", renamed, next ?? "")
  }
  const unmerged = UNMERGED.exec(record)
  if (unmerged !== null) {
    return entryFrom("unmerged", unmerged, undefined)
  }
  if (record.startsWith("? ")) {
    return { kind: "untracked", path: record.slice(2), origPath: undefined, index: "?", worktree: "?" }
  }
  return undefined
}

function unlessPlaceholder(value: string, placeholder: string): string | undefined {
  return value === placeholder ? undefined : value
}

function applyAheadBehind(status: StatusBuilder, value: string): void {
  const [, ahead = "0", behind = "0"] = /^\+(\d+) -(\d+)$/.exec(value) ?? []
  status.ahead = Number(ahead)
  status.behind = Number(behind)
}

type HeaderReader = (status: StatusBuilder, value: string) => void

const HEADER_READERS: ReadonlyMap<string, HeaderReader> = new Map<string, HeaderReader>([
  [
    "branch.oid",
    (status, value) => {
      status.oid = unlessPlaceholder(value, "(initial)")
    },
  ],
  [
    "branch.head",
    (status, value) => {
      status.branch = unlessPlaceholder(value, "(detached)")
    },
  ],
  [
    "branch.upstream",
    (status, value) => {
      status.upstream = value
    },
  ],
  ["branch.ab", applyAheadBehind],
])

function applyHeader(status: StatusBuilder, line: string): void {
  const [key = "", ...rest] = line.split(" ")
  HEADER_READERS.get(key)?.(status, rest.join(" "))
}

/** Parse `git status --porcelain=v2 --branch -z`. */
export function parseStatus(output: string): GitStatus {
  const status: StatusBuilder = {
    branch: undefined,
    oid: undefined,
    upstream: undefined,
    ahead: 0,
    behind: 0,
    entries: [],
  }
  const records = output.split("\0")
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? ""
    if (record.startsWith("# ")) {
      applyHeader(status, record.slice(2))
      continue
    }
    const entry = parseEntry(record, records[i + 1])
    if (entry !== undefined) {
      status.entries.push(entry)
      i += entry.kind === "renamed" ? 1 : 0
    }
  }
  return { ...status, clean: status.entries.length === 0 }
}

/**
 * Parse `git rev-list --left-right --count <a>...<b>`: git prints the left
 * count and the right count, tab-separated, on one line.
 */
export function parseAheadBehind(output: string): GitAheadBehind | undefined {
  const match = /^(\d+)\t(\d+)\s*$/.exec(output)
  return match === null ? undefined : { ahead: Number(match[1]), behind: Number(match[2]) }
}

/** Parse `git rev-list --count <rev>`: one decimal number on one line. */
export function parseCommitCount(output: string): number | undefined {
  const match = /^(\d+)\s*$/.exec(output)
  return match === null ? undefined : Number(match[1])
}

// `<mode> SP <type> SP <oid> TAB <path>`; with -z the path is verbatim and may hold spaces or a line break.
const TREE_ENTRY = /^\d+ (\w+) ([0-9a-f]+)\t([\s\S]+)$/

/**
 * One `git ls-tree` dialect: NUL-separated records, each matched by `record`
 * and built by `entry`, which returns undefined for one to skip. Output that
 * does not read as this dialect at all is refused, not guessed at.
 */
function parseTreeRecords<T>(output: string, record: RegExp, entry: (match: RegExpExecArray) => T | undefined): T[] | undefined {
  const entries: T[] = []
  for (const line of output.split("\0")) {
    if (line === "") continue
    const match = record.exec(line)
    if (match === null) return undefined
    const built = entry(match)
    if (built !== undefined) entries.push(built)
  }
  return entries
}

/**
 * Parse `git ls-tree -r -z`: the files (blobs) of a tree, by path. Anything
 * that is not a file — a submodule's commit — is skipped, and output that does
 * not read as tree entries at all is refused, not guessed at.
 */
export function parseTreeEntries(output: string): GitTreeEntry[] | undefined {
  return parseTreeRecords(output, TREE_ENTRY, ([, type = "", oid = "", path = ""]) => (type === "blob" ? { path, oid } : undefined))
}

// `<mode> SP <oid> SP <stage> TAB <path>`, NUL-terminated.
const INDEX_ENTRY = /^\d+ ([0-9a-f]+) \d\t([\s\S]+)$/

/** Parse `git ls-files --stage -z`: every file of the index, by path. */
export function parseIndexEntries(output: string): GitTreeEntry[] | undefined {
  return parseTreeRecords(output, INDEX_ENTRY, ([, oid = "", path = ""]) => ({ path, oid }))
}

/** Parse `git check-ignore -v -z`: the rule that ignores each path, as `source\0line\0pattern\0path\0`. */
export function parseIgnoreRules(output: string): Map<string, GitIgnoreRule> {
  const fields = output.split("\0")
  const rules = new Map<string, GitIgnoreRule>()
  for (let start = 0; start + 4 <= fields.length; start += 4) {
    const [source = "", line = "", pattern = "", path = ""] = fields.slice(start, start + 4)
    // `-v` reports a `!` rule too, which is one that does not ignore.
    if (!pattern.startsWith("!")) rules.set(path, { source, line: Number(line), pattern })
  }
  return rules
}

// `<mode> SP <type> SP <oid> SP <size> TAB <path>`; -l pads the size with spaces, and prints `-` for a submodule's commit.
const TREE_LISTING = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/

/**
 * Parse `git ls-tree -r -l -z`: every entry of a tree, by path, with its mode,
 * its type and a blob's size. Nothing is skipped — a symbolic link and a
 * submodule are listed as what they are, for the caller to tell apart — and output
 * that does not read as a listing is refused, not guessed at.
 */
export function parseTreeListings(output: string): GitTreeListing[] | undefined {
  return parseTreeRecords(output, TREE_LISTING, ([, mode = "", type = "", oid = "", size = "-", path = ""]) => ({
    path,
    oid,
    mode,
    type,
    size: size === "-" ? 0 : Number(size),
  }))
}

/**
 * Parse `git cat-file --batch` for the objects asked for, in order: each is a
 * `<oid> blob <size>` line, then exactly `size` bytes, then a line feed — or
 * `<oid> missing`. The sizes are in bytes and the output arrives as text, so
 * it is measured in bytes again; a blob that is not valid UTF-8 no longer
 * measures as it did, and the output is refused rather than misread.
 */
export function parseBlobBatch(output: string, oids: readonly string[]): Map<string, string | undefined> | undefined {
  const bytes = Buffer.from(output, "utf8")
  const blobs = new Map<string, string | undefined>()
  let offset = 0
  for (const oid of oids) {
    const lineEnd = bytes.indexOf(0x0a, offset)
    if (lineEnd === -1) return undefined
    const header = bytes.toString("utf8", offset, lineEnd)
    offset = lineEnd + 1
    if (header === `${oid} missing`) {
      blobs.set(oid, undefined)
      continue
    }
    const match = /^([0-9a-f]+) blob (\d+)$/.exec(header)
    if (match === null || match[1] !== oid) return undefined
    const end = offset + Number(match[2])
    if (end >= bytes.length || bytes[end] !== 0x0a) return undefined
    blobs.set(oid, bytes.toString("utf8", offset, end))
    offset = end + 1
  }
  return offset === bytes.length ? blobs : undefined
}

/**
 * NUL-separated fields inside one commit. NUL is the only byte git refuses to
 * store in a commit message, so no subject, author or body can shift a field.
 * The commit records themselves are NUL-terminated by `-z`, so the output is
 * read as fixed-size groups of {@link LOG_FIELD_COUNT}.
 */
export const LOG_FORMAT = ["%H", "%P", "%an", "%ae", "%aI", "%s", "%b"].join("%x00")

const LOG_FIELD_COUNT = 7

function parseLogRecord(fields: readonly string[], start: number): GitLogEntry {
  const [sha = "", parents = "", authorName = "", authorEmail = "", authorDate = "", subject = "", body = ""] =
    fields.slice(start, start + LOG_FIELD_COUNT)
  return {
    sha,
    parents: parents.length === 0 ? [] : parents.split(" "),
    authorName,
    authorEmail,
    authorDate,
    subject,
    // Verbatim: git's own trailing newline stays, and so do a body's blank lines.
    body,
  }
}

/** A commit's time as ISO UTC. git stores whatever was written there, so one no date can hold reads as 1970. */
function isoDate(seconds: number): string {
  const date = new Date(seconds * 1000)
  return (Number.isNaN(date.getTime()) ? new Date(0) : date).toISOString()
}

/** One `for-each-ref` line as a branch's tip; undefined for a line that is not one, and for the remote's HEAD. */
function parseBranchTip(line: string, remotePrefix: string): WorkspaceBranch | undefined {
  const [ref, lastAuthor, date] = line.split("\0")
  if (ref === undefined || lastAuthor === undefined || date === undefined) return undefined
  const local = ref.startsWith("refs/heads/")
  const name = ref.slice(local ? "refs/heads/".length : remotePrefix.length)
  if (!local && name === "HEAD") return undefined
  return { name, local, lastAuthor, lastCommitAt: isoDate(Number(date)) }
}

/**
 * Parse `for-each-ref` lines of full ref name, author and ISO commit date,
 * NUL-separated (the date in seconds), over `refs/heads/` and `refs/remotes/<remote>/`. A branch in
 * both is local, with the author and date of whichever commit is newer.
 */
export function parseBranches(output: string, remote: string): WorkspaceBranch[] {
  const branches = new Map<string, WorkspaceBranch>()
  const remotePrefix = `refs/remotes/${remote}/`
  for (const line of output.split(/\r?\n/)) {
    const tip = parseBranchTip(line, remotePrefix)
    if (tip === undefined) continue
    const seen = branches.get(tip.name)
    if (seen === undefined) branches.set(tip.name, tip)
    else branches.set(tip.name, { ...(tip.lastCommitAt > seen.lastCommitAt ? tip : seen), local: seen.local || tip.local })
  }
  return [...branches.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** Parse `git log -z --format=<LOG_FORMAT>`. */
export function parseLog(output: string): GitLogEntry[] {
  const fields = output.split("\0")
  const entries: GitLogEntry[] = []
  for (let start = 0; start + LOG_FIELD_COUNT <= fields.length; start += LOG_FIELD_COUNT) {
    entries.push(parseLogRecord(fields, start))
  }
  return entries
}
