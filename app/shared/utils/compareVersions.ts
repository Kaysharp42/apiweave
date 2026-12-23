interface ParsedVersion {
  readonly core: readonly number[]
  readonly prerelease: readonly string[]
}

/** Splits `1.2.3-beta.1+build` into its numeric core and prerelease
 * identifiers. Build metadata is dropped — SemVer excludes it from
 * precedence. */
function parseVersion(version: string): ParsedVersion {
  const withoutBuild = version.split("+", 1)[0] ?? ""
  const dash = withoutBuild.indexOf("-")
  const core = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash)
  const prerelease = dash === -1 ? "" : withoutBuild.slice(dash + 1)
  return {
    core: core.split(".").map((part) => Number.parseInt(part, 10) || 0),
    prerelease: prerelease === "" ? [] : prerelease.split("."),
  }
}

/**
 * SemVer §11 precedence for the prerelease segment: a version with no
 * prerelease outranks one that has it, numeric identifiers compare
 * numerically and rank below alphanumeric ones, and when every shared
 * identifier ties the longer list wins.
 */
// fallow-ignore-next-line complexity -- every branch here is a clause of SemVer §11 precedence; splitting them apart would hide the spec rather than simplify it, and the CRAP score is inflated because coverage is estimated from export references while this helper is exercised indirectly through compareVersions' tests
function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1

  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i]
    const y = b[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue

    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) return Number(x) - Number(y)
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/** SemVer precedence: positive when `a` is newer than `b`, negative when older, 0 when equal. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  for (let i = 0; i < Math.max(left.core.length, right.core.length); i++) {
    const difference = (left.core[i] ?? 0) - (right.core[i] ?? 0)
    if (difference !== 0) return difference
  }
  return comparePrerelease(left.prerelease, right.prerelease)
}
