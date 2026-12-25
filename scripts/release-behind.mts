import semver from 'semver'

import {
  publishedFields,
  type PackageManifest,
  type WorkspacePackage,
} from './release-workspace.mts'

/** Our own libraries outside this workspace. Workspace dependents are released by the plan itself. */
const isFirstParty = (name: string): boolean =>
  name.startsWith('@jongleberry/') || name === 'valkyries' || name === 'ssrf-guard'

/**
 * Names the published packages whose last release cannot use a first-party version that the
 * workspace now requires. `releasedManifest` returns undefined for a package with no release yet.
 */
export function findPackagesBehind(
  packages: WorkspacePackage[],
  releasedManifest: (workspacePackage: WorkspacePackage) => PackageManifest | undefined,
): string[] {
  return packages
    .filter((workspacePackage) => {
      const { manifest } = workspacePackage
      if (manifest.private) return false
      const released = releasedManifest(workspacePackage)
      return released !== undefined && excludesFirstParty(released, manifest)
    })
    .map(({ manifest }) => manifest.name)
}

function excludesFirstParty(released: PackageManifest, current: PackageManifest): boolean {
  return [...publishedFields].some((field) =>
    Object.entries(current[field] ?? {}).some(([name, range]) => {
      const releasedRange = released[field]?.[name]
      if (!isFirstParty(name) || releasedRange === undefined) return false
      return !semver.satisfies(semver.minVersion(range)!, releasedRange)
    }),
  )
}
