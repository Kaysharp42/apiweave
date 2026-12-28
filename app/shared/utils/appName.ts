import { WEB_NAME_META } from "@shared/constants/webInterface"

export const OWN_NAME = "APIWeave"

let given: string | undefined

/** For a program that hosts the web interface under a name of its own: its core says that name too. Answers the name before. */
export function setAppName(name: string | undefined): string | undefined {
  const before = given
  given = name
  return before
}

/** What the product calls itself. The formats it reads and writes keep the name APIWeave. */
export function appName(): string {
  if (typeof document !== "undefined") {
    const told = document.querySelector(`meta[name="${WEB_NAME_META}"]`)?.getAttribute("content")
    if (told) return told
  }
  return given ?? OWN_NAME
}
