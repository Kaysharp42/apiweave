import type { CodePullRequest } from "@shared/types/CodePullRequest";

interface CodePullRequestLinkProps {
  readonly pullRequest: CodePullRequest;
  /** Name the code repository before the number. */
  readonly withRepository?: boolean;
}

/**
 * The number as its host writes it (GitLab: `!482`), linking to the page; the
 * window hands that to the system's browser.
 */
export function CodePullRequestLink({
  pullRequest,
  withRepository = false,
}: CodePullRequestLinkProps) {
  const { provider, repository, number, url } = pullRequest;
  const reference = `${provider === "gitlab" ? "!" : "#"}${number}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2 hover:text-text-primary"
    >
      {withRepository ? `${repository} ${reference}` : reference}
    </a>
  );
}
