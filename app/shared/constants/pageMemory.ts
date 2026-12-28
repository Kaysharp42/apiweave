/** What a host that keeps the page's memory holds: these keys and no others. */
export const PAGE_MEMORY_KEY =
  /^(?:(?:apiweave:v1:)?(?:autoSaveEnabled|themePreference|lastWorkspaceSlug)|apiweave:v1:(?:canvasPrefs|runOverviewPrefs|navigation|tutorialProgress)|apiweave\.(?:canvasTips\.dismissed|panelTips\.seen)\.[a-z-]{1,40}|apiweave\.codeMapCard\.dismissed|defaultEnvironment)$/

/** The longest value of one key. The keys hold choices and lists of what was seen, far below this. */
export const PAGE_MEMORY_MAX_VALUE = 65_536
