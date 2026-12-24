import { FRAME_NODE_TYPE, NOTE_NODE_TYPE, isFrameNode } from "../graph/frames"
import type { ChapterNode } from "../types/ChapterNode"

const NAME_LENGTH = 60

interface NamedChapter {
  readonly name: string
  readonly nodeIds: readonly string[]
  readonly color?: string | undefined
}

interface Issue {
  readonly code: "custom"
  readonly path: (string | number)[]
  readonly message: string
}

function issue(path: (string | number)[], message: string): { issue: Issue } {
  return { issue: { code: "custom", path: ["chapters", ...path], message } }
}

/** What is wrong with a chapter's name, given the names before it. */
function nameIssue(name: string, taken: ReadonlySet<string>): string | undefined {
  if (name === "") return "a chapter needs a name"
  if (name.length > NAME_LENGTH) return `a chapter name has at most ${NAME_LENGTH} characters`
  return taken.has(name) ? `"${name}" is used by two chapters` : undefined
}

/** What is wrong with a listed step, given the steps listed before it. */
function memberIssue(node: ChapterNode | undefined, nodeId: string, listed: ReadonlySet<string>): string | undefined {
  if (node === undefined) return `no step has the id "${nodeId}"`
  if (isFrameNode(node) || node.type === NOTE_NODE_TYPE) return `"${nodeId}" is a ${node.type}, not a step`
  return listed.has(nodeId) ? `"${nodeId}" is listed twice; a step is in one chapter` : undefined
}

/** The first thing wrong with the chapters a caller named, if anything. */
function firstIssue(nodes: ReadonlyMap<string, ChapterNode>, chapters: readonly NamedChapter[]): { issue: Issue } | undefined {
  const names = new Set<string>()
  const listed = new Set<string>()
  for (const [at, chapter] of chapters.entries()) {
    const name = chapter.name.trim()
    const badName = nameIssue(name, names)
    if (badName !== undefined) return issue([at, "name"], badName)
    names.add(name)
    for (const [index, nodeId] of chapter.nodeIds.entries()) {
      const badMember = memberIssue(nodes.get(nodeId), nodeId, listed)
      if (badMember !== undefined) return issue([at, "nodeIds", index], badMember)
      listed.add(nodeId)
    }
  }
  return undefined
}

/**
 * Move the listed steps into frames of the given names. A frame of that name is
 * reused, a frame left empty is removed, and every other frame stays. A named
 * frame is nobody's to remove, so it loses its `auto` mark.
 *
 * A layout always follows: a new frame sits at the origin and members keep
 * their place on screen.
 */
export function applyNamedChapters<N extends ChapterNode>(
  nodes: readonly N[],
  chapters: readonly NamedChapter[],
  newId: () => string,
): { nodes: N[] } | { issue: Issue } {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const wrong = firstIssue(byId, chapters)
  if (wrong !== undefined) return wrong

  const named = new Map<string, N>()
  const created: N[] = []
  const owner = new Map<string, string>()
  for (const chapter of chapters) {
    const name = chapter.name.trim()
    const existing = nodes.find((node) => isFrameNode(node) && !named.has(node.nodeId) && node.label?.trim() === name)
    const config: Record<string, unknown> = { ...(existing?.config as object | undefined) }
    delete config["auto"]
    if (chapter.color !== undefined) config["color"] = chapter.color
    const frame = {
      ...(existing ?? { nodeId: newId(), type: FRAME_NODE_TYPE, position: { x: 0, y: 0 } }),
      label: name,
      config,
    } as unknown as N
    named.set(frame.nodeId, frame)
    if (existing === undefined) created.push(frame)
    for (const nodeId of chapter.nodeIds) owner.set(nodeId, frame.nodeId)
  }

  const origin = (frameId: string | undefined): { x: number; y: number } =>
    (frameId === undefined ? undefined : byId.get(frameId)?.position) ?? { x: 0, y: 0 }
  const moved = nodes.map((node) => {
    const parentId = owner.get(node.nodeId)
    if (parentId === undefined || parentId === node.parentId) return named.get(node.nodeId) ?? node
    const from = origin(node.parentId)
    const to = origin(parentId)
    return { ...node, parentId, position: { x: from.x + node.position.x - to.x, y: from.y + node.position.y - to.y } }
  })

  const occupied = new Set(moved.map((node) => node.parentId))
  const emptied = new Set(
    nodes.flatMap((node) => (node.parentId !== undefined && owner.has(node.nodeId) && !occupied.has(node.parentId) ? [node.parentId] : [])),
  )
  return { nodes: [...created, ...moved.filter((node) => !emptied.has(node.nodeId))] }
}
