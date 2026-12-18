/**
 * A run's age in words: "Just now", "5 minutes ago", "3 hours ago" or "6 days
 * ago"; older than a week reads as an absolute local date and time.
 */
export function formatRunRelativeTime(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60)
    return `${diffMins} minute${diffMins > 1 ? "s" : ""} ago`;
  if (diffHours < 24)
    return `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
  if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;

  // The row's title has one line at the panel's 280px minimum; seconds would
  // truncate it there, and the tooltip still carries the full timestamp.
  return (
    date.toLocaleDateString() +
    " " +
    date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  );
}

/**
 * A run's duration: "—" when it has none (still running, or unknown), the
 * exact milliseconds under a second, otherwise seconds to two places. The
 * em dash matches the run view's figures.
 */
export function formatRunDuration(
  duration: number | null | undefined,
): string {
  if (!duration) return "—";
  if (duration < 1000) return `${Math.round(duration)}ms`;
  return `${(duration / 1000).toFixed(2)}s`;
}
