import type { AgentAtWork } from "@shared/types/AgentAtWork"
import type { AgentRepository } from "../repositories"

/** How long a change or a run keeps an agent shown as at work. */
const AT_WORK_MS = 10 * 60_000
/** Caps on the memory, oldest first out: a client that was never disconnected is otherwise kept until quit. */
const MAX_CLIENTS = 200
const MAX_WORKSPACES_PER_CLIENT = 50

const BUSY_MESSAGE = "An agent is making a change here. Try again in a moment."
/** What a launch is named by: a session's id. No other client of ours names itself in this form. */
const SESSION_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/

export interface AgentBranchGuardOptions {
  /** The branch open now; null for an untracked workspace. Read synchronously from the database. */
  readonly openBranch: (workspaceId: string) => string | null
  readonly workflowName: (workflowId: string) => string | null
  /** Per agent session APIWeave launched, its branch. Stored, so that a restart does not lose it. */
  readonly launches: Pick<AgentRepository, "launchBranch" | "setLaunchBranch" | "getSession">
  readonly now?: () => number
}

/** The last thing one client changed or ran in a workspace. */
interface Change {
  readonly agent: string
  readonly branch: string | null
  readonly workflowId: string | null
  readonly at: number
}

/**
 * Keeps an agent's writes on the branch it is working on. It remembers, per
 * client and workspace, that branch, and per workspace who last changed
 * something. A client is one agent across MCP sessions; a call with none (a
 * sessionless one-shot) is neither guarded nor recorded.
 *
 * Every method is synchronous, so that nothing can happen between a check and
 * what follows it.
 */
export class AgentBranchGuard {
  /** Null: the launch's session was removed and its branch with it, so its next write is refused once. */
  private readonly branches = new Map<string, Map<string, string | null>>()
  private readonly changes = new Map<string, Map<string, Change>>()
  private readonly held = new Map<string, number>()
  private readonly switching = new Set<string>()
  /** Disconnected clients: a call of theirs still running records nothing. */
  private readonly forgotten = new Set<string>()
  private readonly now: () => number

  public constructor(private readonly options: AgentBranchGuardOptions) {
    this.now = options.now ?? Date.now
  }

  public isOpen(workspaceId: string, branch: string): boolean {
    return this.options.openBranch(workspaceId) === branch
  }

  /**
   * A client's first call naming a workspace gives it its branch: the one its
   * launch was briefed with, else the open one, or none where its launch's
   * session is gone. Every call keeps it from eviction.
   */
  public see(client: string | undefined, workspaceId: string, launchedAs?: string): void {
    if (client === undefined) return
    this.forgotten.delete(client)
    const known = this.branches.get(client)?.get(workspaceId)
    const branch = known === undefined ? this.startingBranch(workspaceId, launchedAs) : known
    if (branch !== undefined) this.setBranch(client, workspaceId, branch)
  }

  /** A launched agent works on the branch its briefing names, also when the session is a resumed one. */
  public bind(sessionId: string, workspaceId: string, branch: string): void {
    this.options.launches.setLaunchBranch(sessionId, workspaceId, branch)
    this.forgotten.delete(sessionId)
    this.setBranch(sessionId, workspaceId, branch)
  }

  public setBranch(client: string | undefined, workspaceId: string, branch: string | null): void {
    if (client === undefined || this.forgotten.has(client)) return
    const known = this.branches.get(client) ?? new Map<string, string | null>()
    known.delete(workspaceId)
    keep(known, workspaceId, branch, MAX_WORKSPACES_PER_CLIENT)
    this.branches.delete(client)
    keep(this.branches, client, known, MAX_CLIENTS)
  }

  /** The branch this client works on in a workspace, when it is remembered. */
  public branchOf(client: string | undefined, workspaceId: string): string | undefined {
    return client === undefined ? undefined : (this.branches.get(client)?.get(workspaceId) ?? undefined)
  }

  /**
   * The client opened `branch` itself, or merged its way to it. Its launch
   * follows, so that the agent is still there when it reconnects as a new client.
   */
  public moveTo(client: string | undefined, workspaceId: string, branch: string, launchedAs?: string): void {
    if (client === undefined || this.forgotten.has(client)) return
    this.setBranch(client, workspaceId, branch)
    // Only the row of the launch's own workspace takes it.
    if (launchedAs !== undefined) this.options.launches.setLaunchBranch(launchedAs, workspaceId, branch)
  }

  /** A second session under a client's id starts where that client is, and remembers on its own from there. */
  public fork(from: string, to: string): void {
    for (const [workspaceId, branch] of this.branches.get(from) ?? []) this.setBranch(to, workspaceId, branch)
  }

  /** Why this client may not write here: it works on another branch than the open one, or on one no longer known. */
  public movedRefusal(client: string | undefined, workspaceId: string): string | null {
    const mine = client === undefined ? undefined : this.branches.get(client)?.get(workspaceId)
    const open = this.options.openBranch(workspaceId)
    if (mine === undefined || open === null || mine === open) return null
    if (mine !== null) return movedMessage(mine, open)
    // Said once: from here on the client is on the open branch, unless it asks for another.
    this.setBranch(client, workspaceId, open)
    return removedMessage(open)
  }

  /** Count these workspaces as busy until the returned function is called. */
  public hold(workspaceIds: readonly string[]): () => void {
    for (const id of workspaceIds) this.held.set(id, (this.held.get(id) ?? 0) + 1)
    return () => {
      for (const id of workspaceIds) {
        const left = (this.held.get(id) ?? 1) - 1
        if (left > 0) this.held.set(id, left)
        else this.held.delete(id)
      }
    }
  }

  /** Why the workspace's records may not change branch now, or null. */
  public busyWith(workspaceId: string): string | null {
    return this.held.has(workspaceId) ? BUSY_MESSAGE : null
  }

  /** Claim the workspace for one branch switch or merge: two do not run at once. */
  public claimSwitch(workspaceId: string): { readonly refusal: string } | { readonly release: () => void } {
    if (this.switching.has(workspaceId)) return { refusal: "Another agent is switching or merging branches here. Retry in a moment." }
    this.switching.add(workspaceId)
    return { release: () => this.switching.delete(workspaceId) }
  }

  /** This client changed or ran something on the branch open now. */
  public changed(client: string | undefined, agent: string, workspaceId: string, workflowId: string | null): void {
    if (client === undefined || this.forgotten.has(client)) return
    const byClient = new Map(this.recent(workspaceId))
    byClient.delete(client)
    keep(byClient, client, { agent, branch: this.options.openBranch(workspaceId), workflowId, at: this.now() }, MAX_CLIENTS)
    this.changes.set(workspaceId, byClient)
  }

  /** The last agent that changed or ran something on the open branch lately, and is still connected. */
  public atWork(workspaceId: string): AgentAtWork | null {
    const open = this.options.openBranch(workspaceId)
    if (open === null) return null
    const [last] = this.recent(workspaceId).filter(([, change]) => change.branch === open).sort(([, a], [, b]) => b.at - a.at)
    if (last === undefined) return null
    const { agent, at, workflowId } = last[1]
    return { agent, at: new Date(at).toISOString(), workflowName: workflowId === null ? null : this.options.workflowName(workflowId) }
  }

  /** A client that disconnected: its branches and its changes are dropped. */
  public forget(client: string): void {
    this.branches.delete(client)
    for (const byClient of this.changes.values()) byClient.delete(client)
    keepLast(this.forgotten, client)
  }

  private launchedOn(launchedAs: string | undefined, workspaceId: string): string | undefined {
    return launchedAs === undefined ? undefined : this.options.launches.launchBranch(launchedAs, workspaceId)
  }

  /** Undefined for an untracked workspace, null for a launch whose session was removed from the list. */
  private startingBranch(workspaceId: string, launchedAs: string | undefined): string | null | undefined {
    const launched = this.launchedOn(launchedAs, workspaceId)
    if (launched !== undefined) return launched
    const open = this.options.openBranch(workspaceId)
    if (open === null) return undefined
    const removed = launchedAs !== undefined && SESSION_ID.test(launchedAs) && this.options.launches.getSession(launchedAs) === undefined
    return removed ? null : open
  }

  private recent(workspaceId: string): [string, Change][] {
    const since = this.now() - AT_WORK_MS
    return [...(this.changes.get(workspaceId) ?? [])].filter(([, change]) => change.at > since)
  }
}

/** What an agent is told when the workspace is on `open` and it works on `mine`. */
export function movedMessage(mine: string, open: string): string {
  return (
    `This workspace moved to another branch: you were working on ${JSON.stringify(mine)}, and ${JSON.stringify(open)} is open now. `
    + "Nothing was changed. Call branches_use with the branch your task belongs on, then retry."
  )
}

function removedMessage(open: string): string {
  return (
    `This session was removed from APIWeave's list, so the branch it worked on is not known; ${JSON.stringify(open)} is open now. `
    + "Nothing was changed. Call branches_use with the branch your task belongs on, then retry."
  )
}

/** Add `value`, dropping the oldest once the set would pass {@link MAX_CLIENTS}. */
function keepLast(set: Set<string>, value: string): void {
  if (set.size >= MAX_CLIENTS && !set.has(value)) set.delete(set.keys().next().value!)
  set.add(value)
}

/** Set `key`, dropping the oldest entry once the map would pass `cap`. */
function keep<V>(map: Map<string, V>, key: string, value: V, cap: number): void {
  if (map.size >= cap && !map.has(key)) map.delete(map.keys().next().value!)
  map.set(key, value)
}
