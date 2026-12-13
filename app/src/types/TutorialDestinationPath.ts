/**
 * The small, verified set of in-app destinations a lesson may link to. This is
 * deliberately not a command surface: each value resolves to a route that
 * already exists in the router.
 */
export type TutorialDestinationPath =
  | "workflows"
  | "environments"
  | "secrets"
  | "agents"
  | "canvas-settings"
  | "browser-settings"
  | "mcp-server"
  | "version-history"
  | "git-accounts"
  | "updates"
  | "appearance"
  | "background"
  | "about"
  | "network";
