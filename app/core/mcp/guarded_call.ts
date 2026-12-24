import type { ContractResult } from "@shared/contract/errors"
import type { IpcRouter } from "../ipc/router"
import type { AgentBranchGuard } from "./agent_branch_guard"
import type { McpToolSpec } from "./tools"

/** One MCP server's caller, as the guard knows it. */
export interface McpAgentSession {
  readonly guard: AgentBranchGuard
  /** Who is calling across sessions; undefined for a sessionless one-shot. */
  readonly client: () => string | undefined
  /** The APIWeave agent session this caller was started by, when there is one. */
  readonly launchedAs?: string | undefined
}

/**
 * Write tools the generic guard leaves alone: the way back, a merge (guarded
 * on its own path, since a hold would make it find itself busy), deleting a
 * branch that is not open, a new workspace, and stopping a run.
 */
export const UNGUARDED_WRITES: ReadonlySet<string> = new Set(["branches.use", "branches.merge", "branches.delete", "workspaces.create", "runs.cancel", "projects.cancelRun"])

const FINISHED_RUN = new Set(["completed", "failed", "cancelled", "interrupted"])

type Payload = Readonly<Record<string, unknown>>

/** Runs the tool. A branch tool is told the branch the caller works on, when that is remembered. */
type Dispatch = (agentBranch?: string) => Promise<ContractResult<unknown>>

/** Who calls a branch tool. */
interface Caller {
  readonly guard: AgentBranchGuard
  readonly client: string | undefined
  readonly launchedAs: string | undefined
  /** The client's self-reported name. */
  readonly agent: string
}

/**
 * Run one tool call behind the branch guard. A refusal is a `conflict`, given
 * before anything is dispatched.
 */
export async function guardedCall(
  session: McpAgentSession | undefined,
  router: IpcRouter,
  spec: McpToolSpec,
  payload: Payload,
  agent: string,
  dispatch: Dispatch,
  signal?: AbortSignal,
): Promise<ContractResult<unknown>> {
  if (session === undefined) return dispatch()
  const { guard } = session
  // Asked first: nothing below may await between a check and the dispatch.
  const rereads = await continuesFinishedRun(router, spec, payload)
  const client = session.client()
  const workspaceIds = [payload["workspaceId"], payload["targetWorkspaceId"]].filter((id): id is string => typeof id === "string")
  for (const id of workspaceIds) guard.see(client, id, session.launchedAs)

  const tool = `${spec.domain}.${spec.action}`
  const caller: Caller = { guard, client, launchedAs: session.launchedAs, agent }
  if (tool === "branches.use") return useBranch(caller, payload, dispatch, signal)
  if (tool === "branches.merge") return mergeBranch(caller, payload, dispatch, signal)
  if (spec.intent !== "write" || rereads || UNGUARDED_WRITES.has(tool)) return dispatch()

  for (const id of workspaceIds) {
    const moved = guard.movedRefusal(client, id)
    if (moved !== null) return conflict(moved)
  }
  const release = guard.hold(workspaceIds)
  const record = (data: unknown): void => {
    const workflowId = writtenWorkflowId(payload, data)
    for (const id of workspaceIds) guard.changed(client, agent, id, workflowId)
  }
  try {
    const result = await dispatch()
    if (result.ok) record(result.data)
    return result
  } catch (error) {
    // Given up on, not refused: it may have happened.
    if ((error as Error).name === "AbortError") record(undefined)
    throw error
  } finally {
    release()
  }
}

/**
 * `branches_use`: one switch at a time; joining the open branch moves nothing.
 * A cancelled call that finishes all the same leaves the agent's branch as it
 * was, since the agent never hears of the switch: its next write is refused.
 * The agent is then on the branch the call opened, which the remote may spell
 * in another case than was asked for.
 */
async function useBranch(
  { guard, client, launchedAs, agent }: Caller,
  payload: Payload,
  dispatch: Dispatch,
  signal: AbortSignal | undefined,
): Promise<ContractResult<unknown>> {
  const { workspaceId, branch } = payload
  if (typeof workspaceId !== "string" || typeof branch !== "string") return dispatch()
  const joining = guard.isOpen(workspaceId, branch)
  const claim = guard.claimSwitch(workspaceId)
  if ("refusal" in claim && !joining) return conflict(claim.refusal)
  try {
    const result = await dispatch(guard.branchOf(client, workspaceId))
    if (result.ok) {
      if (signal?.aborted !== true) guard.moveTo(client, workspaceId, (result.data as { branch: string }).branch, launchedAs)
      if (!joining) guard.changed(client, agent, workspaceId, null)
    }
    return result
  } finally {
    if ("release" in claim) claim.release()
  }
}

/** `branches_merge`: refused like a write once the workspace moved; a merge takes the agent to main with it. */
async function mergeBranch(
  { guard, client, launchedAs, agent }: Caller,
  payload: Payload,
  dispatch: Dispatch,
  signal: AbortSignal | undefined,
): Promise<ContractResult<unknown>> {
  const { workspaceId } = payload
  if (typeof workspaceId !== "string") return dispatch()
  const moved = guard.movedRefusal(client, workspaceId)
  if (moved !== null) return conflict(moved)
  const claim = guard.claimSwitch(workspaceId)
  if ("refusal" in claim) return conflict(claim.refusal)
  try {
    // The handler reads the open branch after this check: told the agent's, it refuses one opened in between.
    const result = await dispatch(guard.branchOf(client, workspaceId))
    if (result.ok) {
      if (signal?.aborted !== true) guard.moveTo(client, workspaceId, (result.data as { branch: string }).branch, launchedAs)
      guard.changed(client, agent, workspaceId, null)
    }
    return result
  } finally {
    claim.release()
  }
}

/** `browser_inspect` with the runId of a finished run only reads the page it left open. */
async function continuesFinishedRun(router: IpcRouter, spec: McpToolSpec, payload: Payload): Promise<boolean> {
  const { workspaceId, runId } = payload
  if (spec.domain !== "browser" || typeof runId !== "string") return false
  const run = await router.dispatch({ domain: "runs", action: "get", payload: { workspaceId, runId } })
  return run.ok && FINISHED_RUN.has((run.data as { status: string }).status)
}

function writtenWorkflowId(payload: Payload, data: unknown): string | null {
  const named = payload["workflowId"] ?? (data as { workflowId?: unknown } | null | undefined)?.workflowId
  return typeof named === "string" ? named : null
}

function conflict(message: string): ContractResult<never> {
  return { ok: false, error: { code: "conflict", message, details: undefined } }
}
