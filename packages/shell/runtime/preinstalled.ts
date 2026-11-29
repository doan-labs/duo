import { supports } from '../../sdk/compat.ts'
import type { Catalog, CatalogRelease } from '../../sdk/manifest.ts'
import { cdnMirror } from './cdn.ts'
import { getInstalled } from './database.ts'
import { install } from './lifecycle.ts'

type Bundled = { base: string; fallbackBase?: string; release: CatalogRelease }

let loading: Promise<Map<string, Bundled>> | undefined
// Bundled releases this tab already found older than the install. Without it a stale tab, or a
// reader on a newer Store release, would refetch the bundled metadata on every open.
const declined = new Set<string>()

/** The catalog of sandbox apps bundled with the shell. Bytes download on first launch, not at boot. */
export function loadPreinstalled() {
  loading ??= (async () => {
    const response = await fetch('/preinstalled/index.json')
    if (!response.ok) throw new Error('Preinstalled catalog unavailable')
    const catalog: Catalog = await response.json()
    const bundled = new Map<string, Bundled>()
    for (const [id, app] of Object.entries(catalog.apps)) {
      const release = app.releases.find((r) => supports(r.sdk))
      if (release) {
        const origin = `/preinstalled/apps/${id}/${release.release}/`
        const mirror = cdnMirror(origin)
        bundled.set(id, { base: mirror, fallbackBase: mirror === origin ? undefined : origin, release })
      }
    }
    return bundled
  })()
  // A failed fetch must not stick for the life of the tab: the next caller tries again.
  loading.catch(() => {
    loading = undefined
  })
  return loading
}

/** The bundled ids, or none while the index is unreachable: callers treat a miss as "not bundled". */
export async function preinstalledApps() {
  return loadPreinstalled().catch(() => new Map<string, Bundled>())
}

/** The desktop bundle keeps its offline first-boot install; the web calls ensurePreinstalled on demand. */
export async function seedPreinstalled() {
  for (const [id, bundled] of await loadPreinstalled())
    await install(id, bundled.base, bundled.release, {
      seeded: true,
      fallbackBase: bundled.fallbackBase,
      trustedMirror: bundled.fallbackBase !== undefined
    })
}

/**
 * Install or update a bundled app when its scene is opened. An app that is already installed
 * launches what it has if the bundled update cannot be fetched: the update is an improvement,
 * never a precondition. Only a first install propagates its failure.
 */
export async function ensurePreinstalled(id: string) {
  const installed = await getInstalled(id)
  try {
    const bundled = (await loadPreinstalled()).get(id)
    if (!bundled || declined.has(`${id}@${bundled.release.release}`)) return
    if (installed && (installed.source ?? location.origin) !== location.origin) return
    if (
      installed &&
      [installed.current, installed.candidate, installed.failedVersion].includes(bundled.release.release)
    )
      return
    const outcome = await install(id, bundled.base, bundled.release, {
      seeded: true,
      fallbackBase: bundled.fallbackBase,
      trustedMirror: bundled.fallbackBase !== undefined
    })
    if (outcome === 'declined') declined.add(`${id}@${bundled.release.release}`)
  } catch (error) {
    if (!installed || installed.state === 'removing') throw error
  }
}
