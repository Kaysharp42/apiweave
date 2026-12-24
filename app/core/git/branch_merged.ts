/** Pure parts of "is this branch already on the main branch". */

import { isAppWritten } from "@shared/workspace-repo/format"

/**
 * Whether merging a branch into the main branch changes nothing there: the
 * merge settled by itself and left exactly the main branch''s files. That is
 * what a squash or a rebase merge leaves behind.
 */
export function mergeAddsNothing(
  merge: { readonly files: ReadonlyMap<string, string>; readonly conflicts: readonly unknown[] },
  main: ReadonlyMap<string, string>,
): boolean {
  return merge.conflicts.length === 0 && sameFiles(merge.files, main)
}

/** Whether two trees hold the same, the app's own two files aside: an older build wrote them differently. */
export function sameFiles(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>): boolean {
  return [...new Set([...left.keys(), ...right.keys()])].every((path) => isAppWritten(path) || left.get(path) === right.get(path))
}

/**
 * Where one tip of a branch stands against the main branch. `merged`: its own
 * work is there, however it got there. `no_work`: it has none to lose. `open`:
 * it holds something the main branch does not.
 */
export type BranchStanding = "merged" | "no_work" | "open"

/** A branch is on the main branch when nothing of any copy of it is left, and at least one copy had work. */
export function isMerged(tips: readonly (BranchStanding | undefined)[]): boolean {
  return tips.includes("merged") && tips.every((standing) => standing === "merged" || standing === "no_work")
}

/** What has been worked out for a tip against the main branch's; a moved tip on either side is a new question. */
export class BranchStandings {
  private readonly answers = new Map<string, BranchStanding>()

  get(tip: string, mains: readonly string[]): BranchStanding | undefined {
    return this.answers.get(`${tip} ${[...mains].sort().join(" ")}`)
  }

  set(tip: string, mains: readonly string[], standing: BranchStanding): void {
    this.answers.set(`${tip} ${[...mains].sort().join(" ")}`, standing)
  }
}
