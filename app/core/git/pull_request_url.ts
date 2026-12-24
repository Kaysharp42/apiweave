import type { GitProvider } from "@shared/types/GitProvider"

const SCP_LIKE = /^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+)$/

/**
 * The web address of the repository behind a remote URL: host (with an https
 * port) and path, never the credentials. Undefined for a local path.
 */
export function remoteWebRepository(remoteUrl: string): { readonly host: string; readonly path: string } | undefined {
  let host: string
  let repository: string
  if (/^(?:https?|ssh):\/\//i.test(remoteUrl)) {
    if (!URL.canParse(remoteUrl)) return undefined
    const url = new URL(remoteUrl)
    // An ssh or http port is not the https web server's.
    host = url.protocol === "https:" ? url.host : url.hostname
    repository = url.pathname
  } else {
    const scp = SCP_LIKE.exec(remoteUrl)
    // A single letter before the colon is a Windows drive.
    if (scp === null || scp[1]!.length < 2) return undefined
    host = scp[1]!
    repository = scp[2]!
  }
  // Decoded here and encoded once when the page's address is built: a URL's path arrives encoded already.
  repository = decoded(repository).replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "")
  host = host.toLowerCase()
  // GitHub's address for ssh through the https port; its pages are on github.com.
  if (/^ssh\.github\.com(?::\d+)?$/.test(host)) host = "github.com"
  return host === "" || repository === "" ? undefined : { host, path: repository }
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const encodePath = (value: string): string => value.split("/").map(encodeURIComponent).join("/")

/** The host''s "new pull request" page for merging `branch` into `base`. Always https. */
export function pullRequestUrl(provider: GitProvider, host: string, repository: string, base: string, branch: string): string {
  const root = `https://${host}/${encodePath(repository)}`
  if (provider === "github") return `${root}/compare/${encodePath(base)}...${encodePath(branch)}?expand=1`
  const query = new URLSearchParams({ "merge_request[source_branch]": branch, "merge_request[target_branch]": base })
  return `${root}/-/merge_requests/new?${query.toString()}`
}
