/** Every key the page keeps a value under. A host that keeps the page's memory holds these and no others. */
const KEYS = [
  "apiweave:v1:autoSaveEnabled",
  "autoSaveEnabled",
  "apiweave:v1:themePreference",
  "themePreference",
  "apiweave:v1:lastWorkspaceSlug",
  "lastWorkspaceSlug",
  "apiweave:v1:canvasPrefs",
  "apiweave:v1:runOverviewPrefs",
  "apiweave:v1:navigation",
  "apiweave:v1:tutorialProgress",
  "apiweave.codeMapCard.dismissed",
  "defaultEnvironment",
] as const

/** The keys that end in the name of a tip. */
const TIP_PREFIXES = ["apiweave.canvasTips.dismissed.", "apiweave.panelTips.seen."] as const
const TIP_NAME = /^[a-z-]{1,40}$/

/** What the page can ask its memory for: another key does not compile. */
export type PageKey = (typeof KEYS)[number] | `${(typeof TIP_PREFIXES)[number]}${string}`

/** The same rule for a key that arrives as any text. */
export const isPageKey = (key: string): key is PageKey =>
  (KEYS as readonly string[]).includes(key) || TIP_PREFIXES.some((prefix) => key.startsWith(prefix) && TIP_NAME.test(key.slice(prefix.length)))

/** The longest value of one key. The keys hold choices and lists of what was seen, far below this. */
export const PAGE_MEMORY_MAX_VALUE = 65_536
