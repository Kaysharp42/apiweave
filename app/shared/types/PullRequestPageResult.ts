import type { GitBranchRefusal } from "./GitBranchRefusal"

/** `url` is the host's new pull request page, already opened in the browser. */
export type PullRequestPageResult = { readonly ok: true; readonly url: string } | GitBranchRefusal
