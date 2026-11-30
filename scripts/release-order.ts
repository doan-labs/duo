import { semver } from '../packages/sdk/compat.ts'
import type { Release } from '../packages/sdk/manifest.ts'

/**
 * Newest first: version, a prerelease before its stable version, then (shared-deps rebuilds of
 * one version) build time, then build hash. The shell's laterBuild orders installs the same way,
 * so every index, publisher pass and tab settles on the same release.
 */
export function compareReleases(a: Release, b: Release) {
  const x = semver(a.manifest.version)!
  const y = semver(b.manifest.version)!
  const stable = (v: typeof x) => (v.prerelease.length === 0 ? 1 : 0)
  return (
    y.major - x.major ||
    y.minor - x.minor ||
    y.patch - x.patch ||
    stable(y) - stable(x) ||
    // Parsed, not compared as text: commit times can carry different UTC offsets. An untimed
    // build (NaN) is older than any timed one.
    (Date.parse(b.build.at) || 0) - (Date.parse(a.build.at) || 0) ||
    // Code-point order, as laterBuild compares, never locale order.
    (a.build.hash === b.build.hash ? 0 : b.build.hash > a.build.hash ? 1 : -1)
  )
}
