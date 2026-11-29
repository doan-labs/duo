import { supports } from '../../sdk/compat.ts'
import type { Catalog, CatalogRelease } from '../../sdk/manifest.ts'
import { getInstalled } from './database.ts'
import { install } from './lifecycle.ts'

type Bundled = { base: string; release: CatalogRelease }

let loading: Promise<Map<string, Bundled>> | undefined

/** The catalog of sandbox apps bundled with the shell. Bytes download on first launch, not at boot. */
export function loadPreinstalled() {
  loading ??= (async () => {
    const response = await fetch('/preinstalled/index.json')
    if (!response.ok) throw new Error('Preinstalled catalog unavailable')
    const catalog: Catalog = await response.json()
    const bundled = new Map<string, Bundled>()
    for (const [id, app] of Object.entries(catalog.apps)) {
      const release = app.releases.find((r) => supports(r.sdk))
      if (release) bundled.set(id, { base: `/preinstalled/apps/${id}/${release.release}/`, release })
    }
    return bundled
  })()
  return loading
}

export async function preinstalledApps() {
  return (await loadPreinstalled()) ?? new Map<string, Bundled>()
}

/** The desktop bundle keeps its offline first-boot install; the web calls ensurePreinstalled on demand. */
export async function seedPreinstalled() {
  for (const [id, bundled] of await loadPreinstalled())
    await install(id, bundled.base, bundled.release, { seeded: true })
}

/** Install or update a bundled app when its scene is opened. */
export async function ensurePreinstalled(id: string) {
  const bundled = (await loadPreinstalled()).get(id)
  if (!bundled) return
  const installed = await getInstalled(id)
  if (installed && [installed.current, installed.candidate, installed.failedVersion].includes(bundled.release.release))
    return
  await install(id, bundled.base, bundled.release, { seeded: true })
}
