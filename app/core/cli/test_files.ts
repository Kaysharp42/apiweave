import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isNetworkPath } from "../git/code_folder"
import { isInGitFolder, isInside, liesInGitFolder } from "../runner/run_files"

/**
 * Which files the tests may read and send. Nobody can be asked here, and the
 * tests may be somebody else's: the ones beside them, in their folder or its
 * git checkout, and what `--allow-file` names.
 *
 * Never what git keeps in `.git`, where CI systems leave the token they cloned
 * with. And no folder that holds a home folder is taken for the tests' own: a
 * file run from there, or dotfiles kept in git, would open all of it.
 */
export async function testFiles(target: string, isFolder: boolean, allowed: readonly string[]): Promise<(real: string) => boolean> {
  const inFolders = await testFolders(target, isFolder, allowed)
  // Allowed first, then the look: a file of these folders is read, on a share too.
  const judged = (file: string): boolean => inFolders(file) && !isInGitFolder(file) && !liesInGitFolder(file)
  // The real path of a network path is known only now, see `realFile`: it is judged once more.
  return (file) => judged(file) && (!isNetworkPath(file) || !existsSync(file) || judged(realpathSync.native(file)))
}

/** Whether a real path lies in what {@link testFiles} reads from, whatever is there. */
export async function testFolders(target: string, isFolder: boolean, allowed: readonly string[]): Promise<(real: string) => boolean> {
  const real = await fs.realpath(target)
  const folder = isFolder ? real : path.dirname(real)
  const home = await homeFolder()
  const own = [checkoutOf(folder), folder].filter((root) => root !== undefined && (home === undefined || !isInside(root, home)))
  // The folder that was named is the caller's choice, wherever it is.
  if (isFolder) own.push(folder)
  // The root of the file system is nobody's folder of tests.
  const roots = own.filter((root) => root !== undefined && root !== path.dirname(root)) as string[]
  const named = await Promise.all(allowed.map((file) => fs.realpath(file)))
  return (file) => [...named, ...roots].some((root) => isInside(root, file))
}

/** From the user database: CI jobs often point HOME at the checkout. */
async function homeFolder(): Promise<string | undefined> {
  try {
    return await fs.realpath(os.userInfo().homedir)
  } catch {
    // A container may run as a user that has no entry, or no home.
    return undefined
  }
}

function checkoutOf(folder: string): string | undefined {
  if (isRepository(path.join(folder, ".git"))) return folder
  const parent = path.dirname(folder)
  return parent === folder ? undefined : checkoutOf(parent)
}

/** What git takes for one: a repository with a HEAD, or a file that points to one. An empty folder somebody put there is neither. */
function isRepository(git: string): boolean {
  if (existsSync(path.join(git, "HEAD"))) return true
  try {
    // A named pipe would never finish being read.
    if (!statSync(git).isFile()) return false
    const [, store] = /^gitdir: (.+)/.exec(readFileSync(git, "utf8")) ?? []
    return store !== undefined && existsSync(path.resolve(path.dirname(git), store.trim(), "HEAD"))
  } catch {
    return false
  }
}
