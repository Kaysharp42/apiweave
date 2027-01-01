import { z } from "zod"
import type { WorkspaceRepository } from "../repositories"

/** What the user is asked before a run may read files on this computer. */
export interface RunFilesRequest {
  /** Runs started together, such as the rows of a data file, share one answer. A no ends their questions. */
  readonly startedTogether: string
  readonly workspaceId: string
  readonly workflowName: string
  /** The agent that started the run, by its own name for itself. */
  readonly agent?: string
  /** A scheduled run: nobody is there to ask, so only what an "always" answer covers is read. */
  readonly unattended?: true
  /** Real paths, links followed. */
  readonly files: readonly string[]
  /** The hosts they go to, as `scheme://host:port`. One that is only known while the workflow runs stands as written, and is asked about again then. */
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
  /** The last question of each set of runs started together: they are asked one at a time. */
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly refused = new Set<string>()

  constructor(
    private readonly workspaces: Pick<WorkspaceRepository, "getAllowedRunFiles" | "setAllowedRunFiles">,
    private readonly ask: (request: RunFilesRequest, signal: AbortSignal) => Promise<RunFilesDecision>,
  ) {}

  async allow(request: RunFilesRequest, signal: AbortSignal): Promise<boolean> {
    const open = this.unanswered(request)
    if (open === undefined) return true
    if (request.unattended) return false
    const group = request.startedTogether
    const key = JSON.stringify([group, open.files, open.destinations])
    let answer = this.answers.get(key)
    if (answer === undefined) {
      answer = (this.turns.get(group) ?? Promise.resolve()).then(() => this.decide({ ...request, ...open }, signal, key))
      this.turns.set(group, answer.catch(() => undefined))
      this.answers.set(key, answer)
    }
    return (await answer) !== "deny"
  }

  private async decide(request: RunFilesRequest, signal: AbortSignal, key: string): Promise<RunFilesDecision> {
    const { workspaceId, agent = null, startedTogether } = request
    if (this.refused.has(startedTogether)) return "deny"
    // An answer given while this question waited for its turn may cover it.
    const open = this.unanswered(request)
    if (open === undefined) return "once"
    const decision = await this.ask({ ...request, ...open }, signal)
    // A cancelled run closes its question, which says nothing about the others.
    if (signal.aborted) this.answers.delete(key)
    else if (decision === "deny") this.refused.add(startedTogether)
    else if (decision === "always") {
      const added = pairs(open).map((pair) => ({ agent, ...pair }))
      this.workspaces.setAllowedRunFiles(workspaceId, JSON.stringify([...this.allowed(workspaceId), ...added]))
    }
    return decision
  }

  /** What of the request no "always" answers yet; undefined when nothing is left to ask. */
  private unanswered(request: RunFilesRequest): Pick<RunFilesRequest, "files" | "destinations"> | undefined {
    const { workspaceId, agent = null } = request
    const allowed = this.allowed(workspaceId)
    const open = pairs(request).filter(
      ({ file, destination }) => !allowed.some((entry) => entry.agent === agent && entry.file === file && entry.destination === destination),
    )
    if (open.length === 0) return undefined
    return { files: [...new Set(open.map(({ file }) => file))], destinations: [...new Set(open.map(({ destination }) => destination))] }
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
