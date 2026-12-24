import type { GitProvider } from "./GitProvider"

/** The newest pull request (GitLab: merge request) of the code branch named like the workspace's open branch. */
export interface CodePullRequest {
  /** How the number is written: GitHub `#482`, GitLab `!482`. */
  readonly provider: GitProvider
  readonly number: number
  readonly state: "open" | "merged" | "closed"
  /** When it was merged, as an ISO date; null unless `state` is `merged`. */
  readonly mergedAt: string | null
  /** The code repository, e.g. `acme/shop-api`. */
  readonly repository: string
  /** Its page on the host, always https. */
  readonly url: string
}
