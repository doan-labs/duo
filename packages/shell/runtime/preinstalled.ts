import { supports } from '../../sdk/compat.ts'
import { PlatformError } from '../../sdk/guards.ts'
import type { CatalogRelease } from '../../sdk/manifest.ts'
import { validCatalog } from './catalog-shape.ts'
import { cdnMirror } from './cdn.ts'
import { getInstalled } from './database.ts'
import { install, markSeeded } from './lifecycle.ts'

type Bundled = { base: string; fallbackBase?: string; release: CatalogRelease }

let loading: Promise<Map<string, Bundled>> | undefined
// When the last index fetch failed; bundledIndex answers "unreachable" for INDEX_COOLDOWN after it.
export const INDEX_COOLDOWN = 30000
let failedAt = 0
let settled: Map<string, Bundled> | undefined
// Bundled releases this tab already found older than the install. Without it a stale tab, or a
// reader on a newer Store release, would refetch the bundled metadata on every open.
const declined = new Set<string>()
// Ids whose seeded mark this tab already wrote or confirmed.
const marked = new Set<string>()

/**
 * Fires when the index first loads, whichever caller asked: the grid prunes and the Store and
 * Settings decide which rows are system rows only once it is known.
 */
export const indexLoaded = new EventTarget()

/** The catalog of sandbox apps bundled with the shell. Bytes download on first launch, not at boot. */
export function loadPreinstalled() {
  if (loading) return loading
  const load = (async () => {
    // Bounded: boot awaits this, and a stalled response must not hold the grid.
    const response = await fetch('/preinstalled/index.json', { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('Preinstalled catalog unavailable')
    const catalog: unknown = await response.json()
    // Loud once, rather than a map build that throws on a malformed row and leaves the bundle unknown.
    if (!validCatalog(catalog)) throw new Error('Preinstalled catalog is malformed')
    const bundled = new Map<string, Bundled>()
    for (const [id, app] of Object.entries(catalog.apps)) {
      const release = app.releases.find((r) => supports(r.sdk))
      if (release) {
        const origin = `/preinstalled/apps/${id}/${release.release}/`
        const mirror = cdnMirror(origin)
        bundled.set(id, { base: mirror, fallbackBase: mirror === origin ? undefined : origin, release })
      }
    }
    settled = bundled
    // Listeners relabel first; a mark the healing pass writes broadcasts its own change.
    indexLoaded.dispatchEvent(new Event('load'))
    void markBundledInstalls(bundled).catch(() => {})
    return bundled
  })()
  loading = load
  // A failed fetch must not stick for the life of the tab: a later caller tries again.
  load.catch(() => {
    failedAt = Date.now()
    if (loading === load) loading = undefined
  })
  return load
}

/** The index if it has already loaded, without waiting: for paths that must not block on it. */
export function settledIndex() {
  return settled
}

/** A returned connection makes the last failure stale: the next call fetches at once. */
export function forgetIndexFailure() {
  failedAt = 0
}

/** The index, or undefined while it is unreachable (a recent failure answers without a request). */
export async function bundledIndex() {
  if (!loading && Date.now() - failedAt < INDEX_COOLDOWN) return undefined
  return loadPreinstalled().catch(() => undefined)
}

/**
 * Marks every same-origin install of a bundled id as a system row. A Store GET made while the
 * index was unreachable could not tell; this runs once the index loads.
 */
async function markBundledInstalls(index: Map<string, Bundled>) {
  for (const id of index.keys()) {
    if (marked.has(id)) continue
    // One failed id must not leave the rest unmarked; it heals on its next open instead.
    try {
      const installed = await getInstalled(id)
      if (!installed || installed.state === 'removing' || (installed.source ?? location.origin) !== location.origin)
        continue
      if (await markSeeded(id)) marked.add(id)
    } catch (error) {
      console.warn(`Could not mark bundled ${id} as a system app`, error)
    }
  }
}

/** The desktop bundle keeps its offline first-boot install; the web calls ensurePreinstalled on demand. */
export async function seedPreinstalled() {
  for (const [id, bundled] of await loadPreinstalled()) {
    // An install of this id from another catalog is left alone: install would refuse the origin
    // change, and boot awaits this loop.
    const installed = await getInstalled(id)
    if (installed && (installed.source ?? location.origin) !== location.origin) continue
    await install(id, bundled.base, bundled.release, {
      seeded: true,
      fallbackBase: bundled.fallbackBase,
      trustedMirror: bundled.fallbackBase !== undefined
    })
  }
}

// One check per id at a time: reopening an app while its bundled update downloads joins that
// download instead of fetching the same release twice.
const inflight = new Map<string, Promise<void>>()

/**
 * Install or update a bundled app when its scene is opened. An app that is already installed
 * launches what it has if the bundled update cannot be fetched: the update is an improvement,
 * never a precondition. Only a first install propagates its failure.
 */
export function ensurePreinstalled(id: string) {
  const running = inflight.get(id)
  if (running) return running
  const check = ensureOnce(id).finally(() => inflight.delete(id))
  inflight.set(id, check)
  return check
}

async function ensureOnce(id: string) {
  const installed = await getInstalled(id)
  // An install from an external catalog is never a bundled update target, so it costs no index fetch.
  if (installed && (installed.source ?? location.origin) !== location.origin) return
  // An update check runs on every launch of every installed app, so it skips ids the index does
  // not bundle. Both paths respect the failure cooldown: a first install just after a failed index
  // fetch fails at once instead of waiting out a second timeout.
  const index = settled ?? (await bundledIndex())
  if (installed && !index?.has(id)) return
  try {
    if (!index) throw new Error('Preinstalled catalog unavailable')
    const bundled = index.get(id)
    // Keyed on what is installed too: a decline only holds against the release it lost to.
    const decision = `${id}@${installed?.current ?? ''}+${installed?.candidate ?? ''}>${bundled?.release.release}`
    if (!bundled || declined.has(decision)) return
    // A same-origin install of a bundled id is a system row whichever path brought its bytes.
    if (installed && !marked.has(id) && (await markSeeded(id))) marked.add(id)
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
    if (outcome === 'declined') declined.add(decision)
  } catch (error) {
    // Another tab's first install committed while this one downloaded: the app is there to open.
    if (!installed && error instanceof PlatformError && error.code === 'E_STALE') {
      const now = await getInstalled(id)
      if (now && now.state !== 'removing' && (now.source ?? location.origin) === location.origin) return
    }
    if (!installed || installed.state === 'removing') throw error
    // Not surfaced in the UI: the installed release runs, and the next open tries again. This
    // includes integrity failures: rejected bytes were never staged, so the safe outcome is the same.
    console.warn(`Bundled update for ${id} unavailable; opening the installed release`, error)
  }
}
