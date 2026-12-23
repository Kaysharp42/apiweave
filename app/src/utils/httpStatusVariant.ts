import type { BadgeProps } from "../types";

/**
 * The badge colour for an HTTP status: its class, not a single "it worked"
 * colour. 2xx succeeded, 3xx is neutral, 4xx warns, 5xx failed; anything else
 * (or no status) is neutral.
 */
export function httpStatusVariant(
  statusCode: number | undefined,
): NonNullable<BadgeProps["variant"]> {
  if (statusCode === undefined) return "secondary";
  if (statusCode >= 200 && statusCode < 300) return "success";
  if (statusCode >= 400 && statusCode < 500) return "warning";
  if (statusCode >= 500) return "error";
  return "secondary";
}
