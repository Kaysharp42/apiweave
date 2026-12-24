import { ATTRIBUTES_FILE, FORMAT_FILE, WORKSPACE_FILE } from "@shared/workspace-repo/format"

/** Which paths of a repository the workspace format owns. */

/** The folders whose `.json` files belong to the format: a file there that maps to no record is the format's to remove. */
export const RECORD_FOLDERS = ["projects", "workflows", "environments", "presets"] as const

/** Everything the format owns in a commit's tree: the format file's folder, `.gitattributes`, `workspace.json` and the record folders. */
export const FORMAT_PATHS = [".apiweave", ".gitattributes", "workspace.json", ...RECORD_FOLDERS] as const

/** Whether the format owns `relative`, so that a merge has to read it. */
export function isFormatPath(relative: string): boolean {
  return (
    relative === FORMAT_FILE ||
    relative === ATTRIBUTES_FILE ||
    relative === WORKSPACE_FILE ||
    (RECORD_FOLDERS as readonly string[]).includes(relative.split("/")[0] ?? "") && relative.includes("/")
  )
}
