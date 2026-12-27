import { z } from "zod"
import type { AppSettingsRepository } from "../repositories"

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
  /** Where the workflow says its requests go; see `requestDestinations`. */
  readonly destinations: readonly string[]
}

/** "always" also answers for later runs in the workspace that the same party starts. */
export type RunFilesDecision = "once" | "always" | "deny"

/** On this computer only: never in a repository or an export, whose author must not answer for the user. */
const SETTING = "runs.allowedFiles"
const allowedSchema = z.array(z.object({ workspaceId: z.string(), agent: z.string().nullable(), file: z.string() }))
type Allowed = z.infer<typeof allowedSchema>

/**
 * Which files the user lets the runs of a workspace read. A workflow may come
 * from somebody else, through git or an import, and names the files it sends.
 */
export class RunFilePermissions {
  private readonly answers = new Map<string, Promise<RunFilesDecision>>()

  constructor(
    private readonly settings: Pick<AppSettingsRepository, "get" | "set">,
    private readonly ask: (request: RunFilesRequest, signal: AbortSignal) => Promise<RunFilesDecision>,
  ) {}

  async allow(request: RunFilesRequest, signal: AbortSignal): Promise<boolean> {
    const { workspaceId, agent = null } = request
    const allowed = this.allowed()
    const files = request.files.filter((file) => !allowed.some((entry) => entry.workspaceId === workspaceId && entry.agent === agent && entry.file === file))
    if (files.length === 0) return true
    const key = JSON.stringify([request.startedTogether, files])
    let answer = this.answers.get(key)
    if (answer === undefined) {
      answer = this.ask({ ...request, files }, signal).then((decision) => {
        if (decision === "always") this.settings.set(SETTING, JSON.stringify([...this.allowed(), ...files.map((file) => ({ workspaceId, agent, file }))]))
        return decision
      })
      this.answers.set(key, answer)
    }
    return (await answer) !== "deny"
  }

  private allowed(): Allowed {
    try {
      return allowedSchema.parse(JSON.parse(this.settings.get(SETTING) ?? "[]"))
    } catch {
      // Unreadable means the user is asked again.
      return []
    }
  }
}
