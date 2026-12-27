import type { RunFilesDecision, RunFilesRequest } from "../core/services/run_file_permissions"

/** Unanswered is a no, as for an agent's secrets. */
export const RUN_FILES_TIMEOUT_MS = 2 * 60 * 1000

/** In order: the index is what `showMessageBox` answers with. */
export const RUN_FILES_BUTTONS = ["Don't run", "Allow once", "Always allow in this workspace"] as const

export function runFilesDecision(response: number): RunFilesDecision {
  return response === 1 ? "once" : response === 2 ? "always" : "deny"
}

/** So many files that the buttons could leave the screen are asked about in turns, never left out. */
export const RUN_FILES_PER_QUESTION = 8
const DESTINATIONS_SHOWN = 8

/**
 * The question before a run reads files on this computer. Every name in it was
 * chosen by whoever wrote the workflow, so each is quoted, and characters that
 * reorder or hide text are spelled out.
 */
export function runFilesText({ agent, workflowName, files, destinations }: Omit<RunFilesRequest, "startedTogether" | "workspaceId">): { message: string; detail: string } {
  const hidden = destinations.length - DESTINATIONS_SHOWN
  return {
    message: `${agent === undefined ? quoted(workflowName) : `The agent ${quoted(agent)} runs ${quoted(workflowName)}, which`} wants to read ${files.length === 1 ? "a file" : "files"} on this computer`,
    detail: [
      "Files it reads and sends:",
      ...files.map((file) => `  • ${quoted(file)}`),
      "",
      "Its requests go to:",
      ...destinations.slice(0, DESTINATIONS_SHOWN).map((destination) => `  • ${quoted(destination)}`),
      ...(hidden > 0 ? [`  … and ${hidden} more`] : []),
      "",
      "Allow this only if you know these files and trust whoever wrote the workflow. Nothing has been sent yet.",
      `"${RUN_FILES_BUTTONS[2]}" is remembered on this computer. It also covers later changes to the workflows, including where they send these files.`,
    ].join("\n"),
  }
}

function quoted(text: string): string {
  return JSON.stringify(text).replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)
}
