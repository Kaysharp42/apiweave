import type { RunFilesDecision, RunFilesRequest } from "../core/services/run_file_permissions"

/** Unanswered is a no, as for an agent's secrets. */
export const RUN_FILES_TIMEOUT_MS = 2 * 60 * 1000

/** In order: the index is what `showMessageBox` answers with. */
export const RUN_FILES_BUTTONS = ["Don't run", "Allow once", "Always allow in this workspace"] as const

export function runFilesDecision(response: number): RunFilesDecision {
  return response === 1 ? "once" : response === 2 ? "always" : "deny"
}

// The native message box does not scroll, and widens for a name without a
// space. So names are broken into lines here, and only so many lines stand in
// one question that the buttons stay on a 720 pixel high screen. A file path or
// a host is never cut. Widths are in columns: a Latin letter takes one, a
// Chinese or Japanese character two.
const LINE_COLUMNS = 48
const NAMES_PER_LIST = 8
const LINES_PER_LIST = 5
/** Wider than this is not asked about. A DNS name has at most 253 characters. */
const LONGEST_PATH = 400
const LONGEST_HOST = 270
// Spaces the box does not break a line at: after one it would start a line of its own.
const INDENT = "\u00a0".repeat(4)
const BULLET = "\u00a0\u00a0•\u00a0"
/** A workflow or agent name, and an address still holding `{{…}}`, are cut: each is only a label. */
const LABEL_COLUMNS = 80
const UNFINISHED_ADDRESS_COLUMNS = 200

type Shown = Omit<RunFilesRequest, "startedTogether" | "workspaceId">
type Question = { title: string; message: string; detail: string; buttons: string[] }

const TITLE = "Allow a workflow to read your files?"

/** The questions to ask, one after another. All must be answered with yes. */
export function runFilesQuestions({ agent, workflowName, files, destinations }: Shown): Question[] {
  const who = [
    ...(agent === undefined ? [] : [`Agent:\u00a0${cut(quoted(agent), LABEL_COLUMNS)}`]),
    `Workflow:\u00a0${cut(quoted(workflowName), LABEL_COLUMNS)}`,
  ].flatMap((label) => lines(label))
  const names = files.map(quoted)
  // A host name holds no brace: such an address still has a reference in it.
  const unfinished = destinations.some((destination) => destination.includes("{{"))
  const hosts = destinations.map((destination) => (destination.includes("{{") ? cut(quoted(destination), UNFINISHED_ADDRESS_COLUMNS) : quoted(destination)))
  const by = agent === undefined ? "A workflow" : "An agent's workflow"
  if (names.some((name) => columns(name) > LONGEST_PATH) || hosts.some((host) => columns(host) > LONGEST_HOST)) {
    return [{
      title: TITLE,
      message: `${by} was not run`,
      detail: [...who, "", `It sends a file, and a file path or a host is too long to show you in full, so there is nothing to allow.`].join("\n"),
      buttons: [RUN_FILES_BUTTONS[0]],
    }]
  }
  const turns = lists(names).flatMap((shownFiles) => lists(hosts).map((shownHosts) => ({ shownFiles, shownHosts })))
  return turns.map(({ shownFiles, shownHosts }, index) => ({
    title: `${TITLE}${turns.length > 1 ? ` (${index + 1} of ${turns.length})` : ""}`,
    message: `${by} wants to read ${shownFiles.length === 1 ? "a file" : "files"}`,
    detail: [
      ...who,
      "",
      "Files on this computer it reads and sends:",
      ...shownFiles.map(item),
      "",
      "They go to these hosts:",
      ...shownHosts.map(item),
      ...(unfinished ? ["An address with {{…}} is only known while the workflow runs. You are asked again before a file goes there."] : []),
      "",
      "Allow this only if you know these files and trust whoever wrote the workflow. Nothing has been sent there yet.",
      `Your answer holds for every address on these hosts. "${RUN_FILES_BUTTONS[2]}" remembers it on this computer.`,
    ].join("\n"),
    buttons: [...RUN_FILES_BUTTONS],
  }))
}

const item = (name: readonly string[]): string => BULLET + name.join(`\n${INDENT}`)

/** The names, each in its lines, in as many parts as it takes for each to fit a question. */
function lists(names: readonly string[]): string[][][] {
  const parts: string[][][] = []
  let height = 0
  for (const name of names.map(lines)) {
    const part = parts.at(-1)
    if (part === undefined || part.length === NAMES_PER_LIST || height + name.length > LINES_PER_LIST) {
      parts.push([name])
      height = name.length
    } else {
      part.push(name)
      height += name.length
    }
  }
  return parts
}

const width = (character: string): number => (character.codePointAt(0)! < 0x1100 ? 1 : 2)

const columns = (text: string): number => Array.from(text).reduce((sum, character) => sum + width(character), 0)

function lines(text: string): string[] {
  const broken = [""]
  let used = 0
  for (const character of text) {
    if (used + width(character) > LINE_COLUMNS) {
      broken.push("")
      used = 0
    }
    broken[broken.length - 1] += character
    used += width(character)
  }
  return broken
}

function cut(text: string, limit: number): string {
  let kept = ""
  let used = 0
  for (const character of text) {
    used += width(character)
    if (used > limit) return `${kept}…`
    kept += character
  }
  return kept
}

/**
 * Every name in the question was chosen by whoever wrote the workflow, so each
 * is quoted, and characters that control, reorder or hide text are spelled out.
 */
function quoted(text: string): string {
  return JSON.stringify(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)
}
