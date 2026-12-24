import type { GitMergeNote } from "../types/GitMergeNote"

/** A note as one line of a merge commit's message. `sides` names the two copies where they are branches. */
export function describeMergeNote(note: GitMergeNote, sides?: { readonly ours: string; readonly theirs: string }): string {
  const workflow = `workflow "${note.name}"`
  const theirs = sides === undefined ? "the remote copy" : sides.theirs
  const ours = sides === undefined ? "your" : `${sides.ours}'s`
  switch (note.type) {
    case "positions":
      return `${workflow}: kept ${theirs}'s position for ${plural(note.nodeIds.length, "node")} both copies moved (${note.nodeIds.join(", ")})`
    case "order":
      return `project "${note.name}": kept ${theirs}'s workflow order, with ${ours} new workflows after it`
    case "listOrder":
      return `workspace "${note.name}": kept ${theirs}'s order of the sidebar, with ${ours} new items after it`
    case "droppedEdge":
      return `${workflow}: dropped edge ${note.edgeId}, whose ${note.end} ${note.nodeId} was deleted`
    case "freedNode":
      return `${workflow}: node ${note.nodeId} left frame ${note.frameId}, which was deleted`
    case "leftProject":
      return `${workflow} left project ${note.projectId}, which was deleted`
    case "clearedEnvironment":
      return `${workflow} no longer selects environment ${note.environmentId}, which was deleted`
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}
