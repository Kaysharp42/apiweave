import { compareVersions } from "@shared/utils/compareVersions";
import type { ReleaseInterval } from "@shared/types/ReleaseInterval";

/** Whether a release is one of those an upgrade covered; see `ReleaseInterval`. */
export function isInReleaseRange(
  version: string,
  { from, to }: Pick<ReleaseInterval, "from" | "to">,
): boolean {
  if (from === null) return version === to;
  return compareVersions(version, from) > 0 && compareVersions(version, to) <= 0;
}
