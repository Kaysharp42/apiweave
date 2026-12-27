import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isInside } from "../runner/run_files"

/**
 * Which files the tests may read and send. Nobody can be asked here, and the
 * tests may be somebody else's: the ones beside them, in their folder or its
 * git checkout, and what `--allow-file` names.
 *
 * Not what git keeps in `.git`, where CI systems leave the token they cloned
 * with. And no folder that holds a home folder is taken for the tests' own: a
 * file run from there, or dotfiles kept in git, would open all of it.
 */
export async function testFiles(target: string, isFolder: boolean, allowed: readonly string[]): Promise<(real: string) => boolean> {
  const real = await fs.realpath(target)
  const folder = isFolder ? real : path.dirname(real)
  const home = await homeFolder()
  const own = [checkoutOf(folder), folder].filter((root) => root !== undefined && (home === undefined || !isInside(root, home)))
  // The folder that was named is the caller's choice, wherever it is.
  if (isFolder) own.push(folder)
  const named = await Promise.all(allowed.map((file) => fs.realpath(file)))
  return (file) =>
    named.some((root) => isInside(root, file)) ||
    own.some((root) => isInside(root!, file) && !path.relative(root!, file).split(path.sep).some((part) => part.toLowerCase() === ".git"))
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
  if (existsSync(path.join(folder, ".git"))) return folder
  const parent = path.dirname(folder)
  return parent === folder ? undefined : checkoutOf(parent)
}
