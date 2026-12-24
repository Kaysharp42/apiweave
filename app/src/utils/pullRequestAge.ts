import type { CodePullRequest } from "@shared/types/CodePullRequest";
import { formatRunRelativeTime } from "./formatRunTime";

/** When it was merged, for the middle of a sentence: "12 minutes ago", "just now". */
export function pullRequestAge({ mergedAt }: CodePullRequest): string {
  if (mergedAt === null) return "";
  const age = formatRunRelativeTime(mergedAt);
  return age === "Just now" ? "just now" : age;
}
