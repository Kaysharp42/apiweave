import { constants, existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { isNetworkPath, leadsToNetwork } from "../git/code_folder"
import type { WorkflowGraph } from "./executor"

/** The files on this computer the HTTP steps among `nodes` send, as written in the workflow. */
export function filesSentBy(nodes: WorkflowGraph["nodes"]): string[] {
  const files = nodes.flatMap(({ type, config = {} }) => {
    if (type !== "http-request") return []
    if (config["bodyType"] === "form-data") {
      const entries = (config["formDataEntries"] ?? []) as readonly { key?: string; type?: string; value: string; active?: boolean }[]
      return entries.filter((entry) => entry.type === "file" && entry.active !== false && entry.key).map((entry) => entry.value)
    }
    const upload = config["bodyType"] === "binary" ? (config["fileUploads"] as readonly { type: string; value: string }[] | undefined)?.[0] : undefined
    return upload?.type === "path" ? [upload.value] : []
  })
  return [...new Set(files)]
}

/**
 * The file a path leads to once `..` and links are followed; rejects when there
 * is none. A network path is returned as it is: only looking at one signs in to
 * the host it names.
 */
export async function realFile(file: string): Promise<string> {
  const absolute = path.resolve(file)
  if (isNetworkPath(absolute)) return absolute
  if (await leadsToNetwork(absolute, path.parse(absolute).root)) throw new Error("the path is a link to the network")
  return fs.realpath(absolute)
}

/** What makes a folder a git folder, whatever it is called. */
const GIT_FOLDER = ["HEAD", "objects", "refs"]

/**
 * Whether a real path is `.git`, or lies in a folder of that name or in one that
 * is a git folder. Such a file is never sent. Of a network path only the name is
 * judged here, since looking at it signs in to the server it names: ask
 * {@link liesInGitFolder} too once something lets the file be read.
 */
export function isInGitFolder(real: string): boolean {
  return real.split(path.sep).some((part) => part.toLowerCase() === ".git") || (!isNetworkPath(real) && liesInGitFolder(real))
}

/**
 * Whether a folder on the way to `file` is a git folder, by what it holds. The
 * search ends at a checkout: a worktree inside a bare clone is not the clone's.
 */
export function liesInGitFolder(file: string): boolean {
  const folder = path.dirname(file)
  if (folder === file || existsSync(path.join(folder, ".git"))) return false
  return GIT_FOLDER.every((name) => existsSync(path.join(folder, name))) || liesInGitFolder(folder)
}

/** Whether `file` is `folder` or inside it. Both are real paths. */
export function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file)
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/**
 * Reads a file for a run. What the path leads to is judged here, on the file
 * that is then read: a link put in its place after the run was allowed leads
 * somewhere else.
 */
export async function readRunFile(file: string, isAllowed: (real: string) => boolean): Promise<Buffer> {
  const real = await realFile(file)
  // The look into a network path that was put off until now, when it is opened anyway.
  if (!isAllowed(real) || liesInGitFolder(real)) throw new Error(`this run may not read the file ${file}`)
  // Without O_NONBLOCK, opening a named pipe waits for its writer.
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await handle.stat({ bigint: true })
    if (!opened.isFile()) throw new Error(`${file} is not a file`)
    const now = await fs.stat(real, { bigint: true })
    if ((await realFile(real)) !== real || now.ino !== opened.ino || now.dev !== opened.dev) throw new Error(`${file} was replaced while it was read`)
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}
