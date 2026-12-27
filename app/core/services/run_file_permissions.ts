import { z } from "zod"
import type { WorkspaceRepository } from "../repositories"

/** What the user is asked before a run may read files on this computer. */
export interface RunFilesRequest {
  /** Runs started together, such as the rows of a data file, share one answer. */
  readonly startedTogether: string
  readonly workspaceId: string
  readonly workflowName: string
  /** The agent that started the run, by its own name for itself. */
  readonly agent?: string
  /** Real paths, links followed. */
  readonly files: readonly string[]
  /** The hosts they go to. One that is only known while the workflow runs stands as written, and is asked about again then. */
  readonly destinations: readonly string[]
}

/** "always" also answers for later runs in the workspace that the same party starts and that send these files to these hosts. */
export type RunFilesDecision = "once" | "always" | "deny"

const allowedSchema = z.array(z.object({ agent: z.string().nullable(), file: z.string(), destination: z.string() }))
type Allowed = z.infer<typeof allowedSchema>

/**
 * Which files the user lets the runs of a workspace send, and where. A workflow
 * may come from somebody else, through git or an import, and names both.
 */
export class RunFilePermissions {
  private readonly answers = new Map<string, Promise<RunFilesDecision>>()

  constructor(
    private readonly workspaces: Pick<WorkspaceRepository, "getAllowedRunFiles" | "setAllowedRunFiles">,
    private readonly ask: (request: RunFilesRequest, signal: AbortSignal) => Promise<RunFilesDecision>,
  ) {}

  async allow(request: RunFilesRequest, signal: AbortSignal): Promise<boolean> {
    const { workspaceId, agent = null } = request
    const allowed = this.allowed(workspaceId)
    const open = pairs(request).filter(
      ({ file, destination }) => !allowed.some((entry) => entry.agent === agent && entry.file === file && entry.destination === destination),
    )
    if (open.length === 0) return true
    const files = [...new Set(open.map(({ file }) => file))]
    const destinations = [...new Set(open.map(({ destination }) => destination))]
    const key = JSON.stringify([request.startedTogether, files, destinations])
    let answer = this.answers.get(key)
    if (answer === undefined) {
      answer = this.ask({ ...request, files, destinations }, signal).then((decision) => {
        if (decision === "always") {
          const added = pairs({ files, destinations }).map((pair) => ({ agent, ...pair }))
          this.workspaces.setAllowedRunFiles(workspaceId, JSON.stringify([...this.allowed(workspaceId), ...added]))
        }
        return decision
      })
      this.answers.set(key, answer)
    }
    return (await answer) !== "deny"
  }

  private allowed(workspaceId: string): Allowed {
    try {
      return allowedSchema.parse(JSON.parse(this.workspaces.getAllowedRunFiles(workspaceId) ?? "[]"))
    } catch {
      // Unreadable means the user is asked again.
      return []
    }
  }
}

function pairs({ files, destinations }: Pick<RunFilesRequest, "files" | "destinations">): { file: string; destination: string }[] {
  return files.flatMap((file) => destinations.map((destination) => ({ file, destination })))
}
