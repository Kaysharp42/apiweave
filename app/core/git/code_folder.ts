import { promises as fs } from "node:fs"
import path from "node:path"
import type { CodeFolder } from "@shared/types/CodeFolder"

/** A `.git`, `HEAD` or `commondir` file is one short line; anything longer is not one. */
const MAX_BYTES = 4096

/** The packed refs of a repository with tens of thousands of branches still fit. */
const MAX_PACKED_REFS_BYTES = 8 * 1024 * 1024

/** How long a folder may take to answer before it counts as out of reach: a dead network drive can hang for minutes. */
const READ_TIMEOUT_MS = 2000

/** How many links one path may pass through before it counts as a loop. */
const MAX_LINKS = 40

/** What a code folder's repository has checked out, and where its configuration is. */
export interface CodeHead extends Pick<CodeFolder, "branch" | "onMain" | "problem"> {
  /** The repository's config, shared by its worktrees; null when `problem` is set or a link leads it to the network. */
  readonly configFile: string | null
}

const unreadable = (problem: CodeFolder["problem"]): CodeHead => ({ branch: null, onMain: false, problem, configFile: null })

/** The read under way for a folder. One that hangs is waited on again, not started again. */
const reading = new Map<string, Promise<CodeHead>>()

/**
 * The branch checked out in the repository holding `folder`. Reads files only:
 * running git there would run whatever the folder's configuration names. A
 * folder that does not answer within `timeoutMs` is `missing`.
 */
export function readCodeHead(folder: string, timeoutMs: number = READ_TIMEOUT_MS): Promise<CodeHead> {
  let read = reading.get(folder)
  if (read === undefined) {
    read = readNow(folder).finally(() => reading.delete(folder))
    reading.set(folder, read)
  }
  let timer: NodeJS.Timeout
  const late = new Promise<CodeHead>((resolve) => {
    timer = setTimeout(() => resolve(unreadable("missing")), timeoutMs)
  })
  return Promise.race([read, late]).finally(() => clearTimeout(timer))
}

async function readNow(folder: string): Promise<CodeHead> {
  // The folder itself is the user's choice, links and all; what its repository holds is not.
  if ((await statOf(folder, folder))?.isDirectory() !== true) return unreadable("missing")
  const gitDir = await gitDirAbove(folder)
  return gitDir === undefined ? unreadable("not_git") : headOf(gitDir, folder)
}

/**
 * The commit checked out in the repository holding `folder`, read from its
 * files like {@link readCodeHead}. Undefined outside a repository, before its
 * first commit, and for one that keeps its refs in a reftable.
 */
export async function readCheckedOutCommit(folder: string): Promise<string | undefined> {
  const gitDir = await gitDirAbove(folder)
  if (gitDir === undefined) return undefined
  const head = await shortLine(path.join(gitDir, "HEAD"), folder)
  const ref = /^ref: (refs\/heads\/.+)$/.exec(head ?? "")?.[1]
  if (ref === undefined) return commitId(head)
  const commonDir = await commonDirOf(gitDir, folder)
  return commitId(await shortLine(path.join(commonDir, ref), folder)) ?? packedCommit(await packedRefs(commonDir, folder), ref)
}

const commitId = (value: string | undefined): string | undefined => (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value ?? "") ? value : undefined)

async function packedRefs(commonDir: string, folder: string): Promise<string> {
  return (await readText(path.join(commonDir, "packed-refs"), folder, MAX_PACKED_REFS_BYTES)) ?? ""
}

/** `<commit> <ref>` lines. */
function packedCommit(packed: string, ref: string): string | undefined {
  const line = packed.split("\n").find((candidate) => candidate.trimEnd().endsWith(` ${ref}`))
  return commitId(line?.split(" ")[0])
}

async function gitDirAbove(folder: string): Promise<string | undefined> {
  for (let directory = folder; ; directory = path.dirname(directory)) {
    const gitDir = await gitDirOf(directory, folder)
    if (gitDir !== undefined || path.dirname(directory) === directory) return gitDir
  }
}

/** What a repository's worktrees share: the repository itself, or what a worktree's `commondir` names. */
async function commonDirOf(gitDir: string, folder: string): Promise<string> {
  const shared = await shortLine(path.join(gitDir, "commondir"), folder)
  return shared === undefined || isNetworkPath(shared) ? gitDir : path.resolve(gitDir, shared)
}

async function headOf(gitDir: string, folder: string): Promise<CodeHead> {
  const name = /^ref: refs\/heads\/(.+)$/.exec((await shortLine(path.join(gitDir, "HEAD"), folder)) ?? "")?.[1]
  // A reftable repository keeps this placeholder in HEAD, not the branch.
  const branch = name === undefined || name === ".invalid" ? null : name
  const commonDir = await commonDirOf(gitDir, folder)
  const config = path.join(commonDir, "config")
  return {
    branch,
    onMain: branch !== null && (await isMainBranch(commonDir, branch, folder)),
    problem: null,
    configFile: (await leadsToNetwork(config, folder)) ? null : config,
  }
}

/** origin's HEAD names the main branch; a repository that records none goes by the two usual names. */
async function isMainBranch(commonDir: string, branch: string, folder: string): Promise<boolean> {
  // A symbolic ref is always a file of its own: packed-refs holds only commit ids.
  const head = await shortLine(path.join(commonDir, "refs", "remotes", "origin", "HEAD"), folder)
  const named = /^ref: refs\/remotes\/origin\/(.+)$/.exec(head ?? "")?.[1]
  return named === undefined ? branch === "main" || branch === "master" : branch === named
}

/** Where `directory`'s repository keeps HEAD: `.git` itself, or what a worktree's `.git` file points at. */
async function gitDirOf(directory: string, folder: string): Promise<string | undefined> {
  const dotGit = path.join(directory, ".git")
  const stats = await statOf(dotGit, folder)
  if (stats === undefined) return undefined
  if (stats.isDirectory()) return dotGit
  const target = /^gitdir: (.+)$/.exec((await shortLine(dotGit, folder)) ?? "")?.[1]
  return target === undefined || isNetworkPath(target) ? undefined : path.resolve(directory, target)
}

/** A path the folder names is never followed onto the network: opening one would sign in to a host the folder chose. */
export function isNetworkPath(target: string): boolean {
  return /^[\\/]{2}/.test(target)
}

/**
 * Whether opening `file` would follow a link onto the network. Each part is
 * looked at without being followed; `folder` and what is above it are not.
 */
export async function leadsToNetwork(file: string, folder: string, links = 0): Promise<boolean> {
  const { root } = path.parse(file)
  const parts = file.slice(root.length).split(path.sep).filter(Boolean)
  let current = root
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part)
    if (folder === current || folder.startsWith(current + path.sep)) continue
    const stats = await fs.lstat(current).catch(() => undefined)
    // Nothing there, so nothing further along either.
    if (stats === undefined) return false
    if (!stats.isSymbolicLink()) continue
    const target = await fs.readlink(current).catch(() => undefined)
    if (target === undefined || isNetworkPath(target) || links === MAX_LINKS) return true
    const rest = path.join(path.resolve(path.dirname(current), target), ...parts.slice(index + 1))
    return leadsToNetwork(rest, folder, links + 1)
  }
  return false
}

/** Undefined for what is not there, cannot be looked at, or is a link to the network. */
async function statOf(file: string, folder: string) {
  if (await leadsToNetwork(file, folder)) return undefined
  try {
    return await fs.stat(file)
  } catch {
    return undefined
  }
}

const shortLine = (file: string, folder: string): Promise<string | undefined> => readText(file, folder, MAX_BYTES)

async function readText(file: string, folder: string, maxBytes: number): Promise<string | undefined> {
  const stats = await statOf(file, folder)
  if (stats?.isFile() !== true || stats.size > maxBytes) return undefined
  try {
    return (await fs.readFile(file, "utf8")).trim()
  } catch {
    return undefined
  }
}
