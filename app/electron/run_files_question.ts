import type { RunFilesDecision, RunFilesRequest } from "../core/services/run_file_permissions"

/** Unanswered is a no, as for an agent's secrets. */
export const RUN_FILES_TIMEOUT_MS = 2 * 60 * 1000

/** In order: the index is what `showMessageBox` answers with. */
export const RUN_FILES_BUTTONS = ["Don't run", "Allow once", "Always allow in this workspace"] as const

export function runFilesDecision(response: number): RunFilesDecision {
  return response === 1 ? "once" : response === 2 ? "always" : "deny"
}

/** So many names that the buttons could leave the screen are asked about in turns, never left out. */
const NAMES_PER_QUESTION = 8

type Shown = Omit<RunFilesRequest, "startedTogether" | "workspaceId">

/** The questions to ask, one after another. All must be answered with yes. */
export function runFilesQuestions(request: Shown): { title: string; message: string; detail: string }[] {
  const turns = chunks(request.files).flatMap((files) => chunks(request.destinations).map((destinations) => ({ ...request, files, destinations })))
  return turns.map((turn, index) => ({
    title: `Allow a workflow to read your files?${turns.length > 1 ? ` (${index + 1} of ${turns.length})` : ""}`,
    ...runFilesText(turn),
  }))
}

/**
 * Every name in the question was chosen by whoever wrote the workflow, so each
 * is quoted, and characters that reorder or hide text are spelled out.
 */
function runFilesText({ agent, workflowName, files, destinations }: Shown): { message: string; detail: string } {
  return {
    message: `${agent === undefined ? quoted(workflowName) : `The agent ${quoted(agent)} runs ${quoted(workflowName)}, which`} wants to read ${files.length === 1 ? "a file" : "files"} on this computer`,
    detail: [
      "Files it reads and sends:",
      ...files.map((file) => `  • ${quoted(file)}`),
      "",
      "They go to:",
      ...destinations.map((destination) => `  • ${quoted(destination)}`),
      // A host name holds no brace: this address still has a reference in it.
      ...(destinations.some((destination) => destination.includes("{")) ? ["An address with {{…}} is only known while the workflow runs. You are asked again before a file goes there."] : []),
      "",
      "Allow this only if you know these files and trust whoever wrote the workflow. Nothing has been sent there yet.",
      `"${RUN_FILES_BUTTONS[2]}" is remembered on this computer, for these files and these addresses.`,
    ].join("\n"),
  }
}

function chunks(names: readonly string[]): string[][] {
  return Array.from({ length: Math.ceil(names.length / NAMES_PER_QUESTION) }, (_, index) => names.slice(index * NAMES_PER_QUESTION, (index + 1) * NAMES_PER_QUESTION))
}

function quoted(text: string): string {
  return JSON.stringify(text).replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)
}
