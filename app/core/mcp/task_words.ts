import type { ListPromptsResult } from "@modelcontextprotocol/sdk/types.js"

/**
 * Claude Code and OpenCode split what is typed after a prompt command on spaces
 * and hand out one word per declared argument, dropping the rest. A prompt whose
 * one argument is a sentence therefore declares a slot per word to those two,
 * and joins them again. Other clients show a form field per argument, so they
 * see the one real argument.
 *
 * Imported by the stdio launcher, which answers `prompts/list` itself: keep it
 * free of dependencies.
 */
const WORD_SPLITTING_CLIENTS: ReadonlySet<string> = new Set(["claude-code", "opencode"])

export const TASK_ARG = "task"
export const TASK_WORD_LIMIT = 200

/** The slots after `task`, which takes the first word: `task_2` … `task_200`. */
export const TASK_WORD_ARGS: readonly string[] = Array.from({ length: TASK_WORD_LIMIT - 1 }, (_, index) => `${TASK_ARG}_${index + 2}`)

/** The prompt list as `clientName` needs it: with a slot per word when it splits on spaces. */
export function promptsForClient(list: ListPromptsResult, clientName: string | undefined): ListPromptsResult {
  if (clientName === undefined || !WORD_SPLITTING_CLIENTS.has(clientName)) return list
  const slots = TASK_WORD_ARGS.map((name) => ({ name, required: false }))
  return {
    ...list,
    prompts: list.prompts.map((prompt) =>
      prompt.arguments?.some((argument) => argument.name === TASK_ARG)
        ? { ...prompt, arguments: [...prompt.arguments, ...slots] }
        : prompt,
    ),
  }
}

/** Everything typed after the command, in order, whether it came whole or a word at a time. */
export function typedTaskParts(args: Readonly<Record<string, string | undefined>>): readonly string[] {
  return [TASK_ARG, ...TASK_WORD_ARGS].map((name) => args[name]).filter((part): part is string => part !== undefined)
}
