/**
 * The text itself when it fits in `max` UTF-16 units; otherwise its start with
 * an ellipsis, in `max` units at most. The cut drops a high surrogate left at
 * its end, so no emoji is split into a character that cannot be read.
 */
export function shortenText(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()
  return `${head}…`
}
