import { PREVIEW_FEATURES } from '../../sdk/preview-features.ts'
import type { App } from '../../uikit/app.ts'
import { APPS, LEFT, RIGHT } from '../apps.ts'
import { isDesktop } from '../native.ts'
import { startCatalog } from './catalog.ts'
import { allInstalled, changes, getInstalled, getRelease, listenDatabase } from './database.ts'
import { development, loadDevelopment } from './development.ts'
import { reconcile, startLifecycle } from './lifecycle.ts'
import {
  bundledIndex,
  forgetIndexFailure,
  INDEX_COOLDOWN,
  indexLoaded,
  seedPreinstalled,
  settledIndex
} from './preinstalled.ts'
import { startWidgets } from './widgets.tsx'

let revision = 0
const listeners = new Set<() => void>()
const icons = new Map<string, { release: string; url: string }>()
// Where apps.ts places each release on the home screen, read before any is spliced out.
// A release listed only in APPS (inside a folder) has no home-screen slot; a new install lands last on the right.
const SLOTS = new Map<string, [App[], number] | null>()
for (const a of APPS) if (a.id) SLOTS.set(a.id, null)
for (const list of [LEFT, RIGHT]) list.forEach((a, i) => a.id && SLOTS.set(a.id, [list, i]))
export const registryRevision = () => revision
export const subscribeRegistry = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
let boot: Promise<void> | undefined
let refreshing = Promise.resolve()
export function refreshRegistry() {
  refreshing = refreshing
    .catch(() => {})
    .then(async () => {
      const installed = (await allInstalled()).filter((a) => a.state !== 'removing')
      for (const id of development.keys()) {
        const app = await getInstalled(id)
        if (app && app.state !== 'removing') installed.push(app)
      }
      const current = new Set(installed.map((a) => a.id))
      // An unreachable bundled index says nothing about which tiles are bundled, and a pruned
      // tile has no way back, so nothing is pruned until the index loads. Never waited on: the
      // load that boot starts refreshes again when it lands.
      const bundled = settledIndex()
      if (bundled)
        for (const list of [APPS, LEFT, RIGHT])
          for (let i = list.length - 1; i >= 0; i--)
            if (list[i]!.id && !current.has(list[i]!.id!) && !bundled.has(list[i]!.id!)) list.splice(i, 1)
      for (const [id, icon] of icons)
        if (!current.has(id)) {
          URL.revokeObjectURL(icon.url)
          icons.delete(id)
        }
      for (const app of installed) {
        const bundle = development.get(app.id)?.bundle ?? (await getRelease(app.current))
        if (!bundle) continue
        const old = icons.get(app.id)
        if (old?.release !== app.current) {
          if (old) URL.revokeObjectURL(old.url)
          icons.set(app.id, { release: app.current, url: URL.createObjectURL(bundle.icons[0]!) })
        }
        const manifest = bundle.release.manifest
        const tile: App = {
          id: app.id,
          name: manifest.name + (development.has(app.id) ? ' DEV' : ''),
          light: manifest.light,
          edge: manifest.edge,
          icon: icons.get(app.id)!.url,
          view: () => null
        }
        const existing = APPS.find((a) => a.id === app.id)
        if (existing) Object.assign(existing, tile)
        else {
          APPS.push(tile)
          const slot: [App[], number] | null | undefined = SLOTS.has(app.id) ? SLOTS.get(app.id) : [RIGHT, RIGHT.length]
          if (slot) slot[0].splice(Math.min(slot[1], slot[0].length), 0, tile)
        }
      }
      revision++
      for (const fn of listeners) fn()
    })
  return refreshing
}
export function bootRegistry() {
  if (boot) return boot
  boot = (async () => {
    listenDatabase()
    startLifecycle()
    changes.addEventListener('change', () => {
      void refreshRegistry().catch(() => {})
    })
    await reconcile()
    // The web only needs the bundled index to label rows, prune tiles and open scenes, and
    // retries it on demand, so boot starts it and paints without it; the grid refreshes when it
    // lands. The desktop seeds from its own bundle.
    if (isDesktop) await seedPreinstalled()
    else {
      indexLoaded.addEventListener('load', () => {
        void refreshRegistry().catch(() => {})
      })
      // Pruning waits for the index, so a failed boot fetch is retried past the cooldown a few
      // times, and again whenever the connection returns, rather than leaving stale tiles until
      // some app open fetches it.
      const settle = (left: number) =>
        void bundledIndex().then((index) => {
          if (!index && left > 0) setTimeout(() => settle(left - 1), INDEX_COOLDOWN + 1000)
        })
      settle(2)
      addEventListener('online', () => {
        if (settledIndex()) return
        forgetIndexFailure()
        settle(0)
      })
    }
    const dev = new URLSearchParams(location.search).get('dev')
    if (dev) {
      if (!PREVIEW_FEATURES.developmentLoader)
        throw new Error('Live development loading is deferred. Install the separate app catalog from App Store instead')
      await loadDevelopment(dev)
    }
    await refreshRegistry()
    startCatalog()
    startWidgets()
  })()
  return boot
}
