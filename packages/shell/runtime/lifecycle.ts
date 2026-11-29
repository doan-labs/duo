import { bytes, keyValid, PlatformError, valueValid } from '../../sdk/guards.ts'
import { type CatalogRelease, type Release, releaseId } from '../../sdk/manifest.ts'
import { LIMITS } from '../../sdk/protocol.ts'
import { firstPartyMirror } from './cdn.ts'
import {
  allInstalled,
  appLock,
  authority,
  broadcast,
  type Checkpoint,
  entries,
  getInstalled,
  getRelease,
  type Installed,
  type Meta,
  put,
  range,
  read,
  result,
  STORES,
  type StoredRelease,
  type StoredWidget,
  transaction,
  writeAuthority
} from './database.ts'
import { clearNotices } from './notifications.ts'
import { Declined, download, laterBuild } from './releases.ts'
import { emptyMeta } from './storage.ts'

export const tabId = crypto.randomUUID()
const sessions = new Map<string, { generation: number; views: number }>()
export async function lease(id: string, generation: number, views: number) {
  if (views) sessions.set(id, { generation, views })
  else sessions.delete(id)
  await transaction(['installed', 'leases'], 'readwrite', async (tx) => {
    if (views) {
      await authority(tx, id, generation)
      await put(tx, 'leases', [id, tabId], { views, heartbeat: Date.now() })
    } else tx.objectStore('leases').delete([id, tabId])
  })
  if (!views) await activate(id)
}
async function freshLeases(tx: IDBTransaction, id: string) {
  const leases = await entries<{ views: number; heartbeat: number }>(tx, 'leases', id)
  for (const [key, value] of leases)
    if (Date.now() - value.heartbeat >= 30000) tx.objectStore('leases').delete([id, key])
  return leases.some(([, value]) => value.views > 0 && Date.now() - value.heartbeat < 30000)
}
let timer: ReturnType<typeof setInterval> | undefined
let reconciling = false
export function startLifecycle() {
  if (timer) return
  timer = setInterval(() => {
    for (const [id, value] of sessions) void lease(id, value.generation, value.views).catch(() => broadcast({ id }))
    // A cycle slower than the interval would pile appLock waiters up unboundedly.
    if (reconciling) return
    reconciling = true
    void reconcile()
      .catch(() => {})
      .finally(() => {
        reconciling = false
      })
  }, 10000)
  addEventListener('pagehide', () => {
    for (const id of sessions.keys())
      void transaction(['leases'], 'readwrite', async (tx) => {
        tx.objectStore('leases').delete([id, tabId])
      }).catch(() => {})
  })
}
async function checkpoint(tx: IDBTransaction, id: string): Promise<Checkpoint> {
  return {
    entries: await entries<string>(tx, 'appdata', id),
    meta: (await read<Meta>(tx, 'meta', id)) ?? emptyMeta(),
    widgets: await entries<StoredWidget>(tx, 'widgets', id),
    takenAt: Date.now()
  }
}
async function replaceData(tx: IDBTransaction, id: string, data: Checkpoint) {
  tx.objectStore('appdata').delete(range(id))
  tx.objectStore('widgets').delete(range(id))
  for (const [key, value] of data.entries) await put(tx, 'appdata', [id, key], value)
  for (const [key, value] of data.widgets) await put(tx, 'widgets', [id, key], value)
  await put(tx, 'meta', id, data.meta)
}
export async function migrateNotes(id: string) {
  if (id !== 'labs.doan.ipduo.notes') return
  const prefix = 'duo.notes.'
  const legacy: [string, string][] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith(prefix)) legacy.push([key, localStorage.getItem(key)!])
  }
  const installed = await getInstalled(id)
  if (!installed || (installed.source ?? location.origin) !== location.origin) return
  const imported = await transaction(['installed', 'appdata', 'meta', 'legacy', 'marks'], 'readwrite', async (tx) => {
    await authority(tx, id, installed.generation, true)
    const mark = (await read<{ seeded?: true; migrated?: true }>(tx, 'marks', id)) ?? {}
    if (mark.migrated) return false
    let used = 0
    for (const [key, value] of legacy) {
      const k = key.slice(prefix.length)
      if (!keyValid(k) || !valueValid(value)) throw new PlatformError('E_STORAGE', 'Legacy note exceeds storage limits')
      used += bytes(k) + bytes(value)
      await put(tx, 'appdata', [id, k], value)
    }
    if (used > LIMITS.storage || legacy.length > LIMITS.keys)
      throw new PlatformError('E_STORAGE', 'Legacy notes exceed quota')
    await put(tx, 'meta', id, { rev: legacy.length, used })
    await put(tx, 'legacy', id, legacy)
    await put(tx, 'marks', id, { ...mark, migrated: true })
    return true
  })
  // A restart after commit also verifies the saved snapshot before conditional cleanup.
  const saved = await transaction(['legacy', 'appdata', 'installed'], 'readonly', async (tx) => {
    await authority(tx, id, installed.generation)
    const snapshot = imported ? legacy : ((await read<[string, string][]>(tx, 'legacy', id)) ?? [])
    for (const [key, value] of snapshot)
      if ((await read(tx, 'appdata', [id, key.slice(prefix.length)])) !== value) return []
    return snapshot
  })
  for (const [key, value] of saved) if (localStorage.getItem(key) === value) localStorage.removeItem(key)
}
/**
 * Records that a same-origin install is a bundled app, so its system-row status (no Remove)
 * survives an unreachable bundled index. Seeding writes the same mark; this covers releases
 * that arrived through the Store or matched the bundled release without being seeded. Returns
 * whether the id now carries the mark: false for a missing, removing or foreign install.
 */
export async function markSeeded(id: string) {
  const outcome = await appLock(id, () =>
    transaction(['installed', 'marks'], 'readwrite', async (tx) => {
      const app = await read<Installed>(tx, 'installed', id)
      if (!app || app.state === 'removing' || (app.source ?? location.origin) !== location.origin) return 'none'
      const mark = (await read<{ seeded?: boolean }>(tx, 'marks', id)) ?? {}
      if (mark.seeded) return 'held'
      await put(tx, 'marks', id, { ...mark, seeded: true })
      return 'wrote'
    })
  )
  // The Store and Settings re-read system rows on a change; a healed mark must reach them.
  if (outcome === 'wrote') broadcast({ id })
  return outcome !== 'none'
}
// The Store shows an install error on its row as written.
const CHANGED = 'This app changed while it downloaded. Try again.'
export async function install(
  id: string,
  base: string,
  listed?: CatalogRelease,
  options: {
    seeded?: boolean
    // A Store GET of a bundled id: a system row like a seeded install, but without the seeded
    // install's ordering rules. Written with the install so no crash can leave it unmarked.
    system?: boolean
    fallbackBase?: string
    trustedMirror?: boolean
    progress?: (ratio: number) => void
  } = {}
) {
  // Decided and downloaded outside the app lock: a background bundled update on a slow network
  // must not hold a launch, which takes the same lock. The commit below re-checks what it read:
  // an activation or another install landing meanwhile makes it stale, and a background update
  // that loses this way is dropped and retried on the next open, which is the safe outcome.
  // Row and mark from one snapshot, so the commit's generation check sees what was decided against.
  const [old, seeded] = await transaction(
    ['installed', 'marks'],
    'readonly',
    async (tx) =>
      [
        await read<Installed>(tx, 'installed', id),
        await read<{ seeded?: boolean; generation?: number }>(tx, 'marks', id)
      ] as const
  )
  const mirror = options.trustedMirror === true && firstPartyMirror(base)
  const source = mirror ? location.origin : new URL(base, location.href).origin
  if (old && (old.source ?? location.origin) !== source)
    throw new PlatformError(
      'E_DENIED',
      `Installed from ${old.source ?? location.origin}; this catalog is ${source}. Updates must come from the app’s installed catalog origin. To switch, Remove App, then GET it from this catalog.`
    )
  // A rebuilt bundle is a new release id, so a changed preinstalled app re-seeds as a candidate.
  if (options.seeded && seeded?.seeded && (!listed || old?.current === listed.release)) return
  // A stale tab must not turn its older bundled catalog into a downgrade of the running
  // release or of a newer staged candidate. Decided from the metadata alone, so an older
  // bundled release never costs its payload.
  const held: Release[] = []
  if (options.seeded && old)
    for (const kept of new Set([old.current, old.candidate]))
      if (kept) {
        const stored = await getRelease(kept)
        if (stored) held.push(stored.release)
      }
  const accept = held.length
    ? (release: Release) =>
        [old!.current, old!.candidate].includes(releaseId(release)) || held.every((kept) => laterBuild(release, kept))
    : undefined
  let bundle: StoredRelease
  try {
    bundle = await download(base, id, listed, options.progress, false, mirror, accept)
  } catch (error) {
    if (error instanceof Declined) return 'declined'
    if (!options.fallbackBase) throw error
    try {
      bundle = await download(options.fallbackBase, id, listed, options.progress, false, false, accept)
    } catch (fallbackError) {
      if (fallbackError instanceof Declined) return 'declined'
      throw fallbackError
    }
  }
  const next = releaseId(bundle.release)
  return appLock(id, async () => {
    await transaction(['installed', 'releases', 'marks'], 'readwrite', async (tx) => {
      const current = await read<Installed>(tx, 'installed', id)
      // A row another catalog installed meanwhile is never adopted, even holding the same release.
      if (current?.state === 'removing' || (current && (current.source ?? location.origin) !== source))
        throw new PlatformError('E_STALE', CHANGED)
      // A concurrent install that already holds this release leaves nothing to undo; any other
      // change since the decision (a removal, an activation, another staged release) makes it stale.
      const holds = !!current && [current.current, current.candidate].includes(next)
      if (
        !holds &&
        (current?.generation !== old?.generation ||
          current?.current !== old?.current ||
          current?.candidate !== old?.candidate)
      )
        throw new PlatformError('E_STALE', CHANGED)
      // No row then and none now can still hide an install and a removal in between: every
      // install bumps the mark's generation, which survives the removal, so a moved one is stale
      // and a removed app is never brought back by a download that started before it. Row and
      // mark were read in one transaction, so no install can fall between them.
      if (
        !current &&
        ((await read<{ generation?: number }>(tx, 'marks', id))?.generation ?? 0) !== (seeded?.generation ?? 0)
      )
        throw new PlatformError('E_STALE', CHANGED)
      const collision = await read<StoredRelease>(tx, 'releases', next)
      if (collision && collision.release.manifest.id !== id)
        throw new PlatformError('E_STORAGE', 'Release identity collision')
      await put(tx, 'releases', next, bundle)
      if (!current) {
        const mark = (await read<{ generation?: number }>(tx, 'marks', id)) ?? {}
        const generation = (mark.generation ?? 0) + 1
        await put(tx, 'marks', id, { ...mark, generation })
        await put(tx, 'installed', id, {
          id,
          current: next,
          state: 'ready',
          generation,
          installedAt: Date.now(),
          source,
          attempts: 0
        } satisfies Installed)
      } else if (current.current !== next && current.failedVersion !== next)
        await put(tx, 'installed', id, { ...current, candidate: next, failedVersion: undefined })
      if (options.seeded || (options.system && source === location.origin))
        await put(tx, 'marks', id, { ...(await read<object>(tx, 'marks', id)), seeded: true })
    })
    await migrateNotes(id)
    broadcast({ id })
    await activateLocked(id)
  })
}
async function activateLocked(id: string) {
  const initial = await getInstalled(id)
  if (!initial?.candidate || initial.state === 'removing' || initial.failedVersion === initial.candidate) return
  await transaction(['installed', 'leases', 'checkpoints', 'appdata', 'meta', 'widgets'], 'readwrite', async (tx) => {
    const app = await authority(tx, id, initial.generation, true)
    if (!app.candidate || (await freshLeases(tx, id))) return
    const old = app.current
    if (app.state === 'ready') {
      await put(tx, 'checkpoints', [id, old], await checkpoint(tx, id))
      app.recovery = { release: old, checkpoint: [id, old] }
    }
    app.current = app.candidate
    delete app.candidate
    app.state = 'trial'
    app.attempts = 0
    app.generation++
    app.migration = { from: old, to: app.current, done: false }
    await put(tx, 'installed', id, app)
  })
  broadcast({ id })
}
export const activate = (id: string) => appLock(id, () => activateLocked(id))
export async function launchAttempt(id: string, force = false): Promise<Installed> {
  return appLock(id, async () => {
    await migrateNotes(id)
    const initial = await getInstalled(id)
    if (!initial) throw new PlatformError('E_GONE')
    return transaction(['installed', 'leases'], 'readwrite', async (tx) => {
      const app = await authority(tx, id, initial.generation)
      if (app.attempts >= 2 && app.recovery && !force)
        throw new PlatformError('E_CLOSED', 'Restore previous version or try again')
      app.attempts++
      await writeAuthority(tx, app)
      await put(tx, 'leases', [id, tabId], { views: 1, heartbeat: Date.now() })
      sessions.set(id, { generation: app.generation, views: 1 })
      return app
    })
  })
}
export async function ready(id: string, generation: number) {
  if (id.startsWith('dev:')) return
  await appLock(id, () =>
    transaction(['installed', 'checkpoints', 'releases'], 'readwrite', async (tx) => {
      const app = await authority(tx, id, generation)
      app.attempts = 0
      app.state = 'ready'
      if (app.migration) app.migration.done = true
      const checkpoints = await entries<Checkpoint>(tx, 'checkpoints', id)
      for (const [release] of checkpoints)
        if (release !== app.recovery?.release) {
          tx.objectStore('checkpoints').delete([id, release])
          if (release !== app.current && release !== app.candidate && release !== app.failedVersion)
            tx.objectStore('releases').delete(release)
        }
      await put(tx, 'installed', id, app)
    })
  )
  broadcast({ id })
}
export async function restore(id: string) {
  await appLock(id, async () => {
    const initial = await getInstalled(id)
    if (!initial) throw new PlatformError('E_GONE')
    await transaction([...STORES], 'readwrite', async (tx) => {
      const app = await authority(tx, id, initial.generation, true)
      if (!app.recovery || (await freshLeases(tx, id)))
        throw new PlatformError('E_STALE', 'Close the app before restoring')
      const saved = await read<Checkpoint>(tx, 'checkpoints', app.recovery.checkpoint)
      if (!saved) throw new PlatformError('E_STORAGE', 'Recovery checkpoint missing')
      tx.objectStore('recovery').delete(range(id))
      await put(tx, 'recovery', [id, app.current], await checkpoint(tx, id))
      await replaceData(tx, id, saved)
      app.failedVersion = app.current
      app.current = app.recovery.release
      app.state = 'ready'
      app.attempts = 0
      app.generation++
      delete app.candidate
      delete app.migration
      await put(tx, 'installed', id, app)
    })
  })
  broadcast({ id })
}
export async function retry(id: string) {
  await appLock(id, async () => {
    await transaction(['installed'], 'readwrite', async (tx) => {
      const app = await read<Installed>(tx, 'installed', id)
      if (!app || app.state === 'removing') throw new PlatformError('E_GONE')
      app.candidate = app.failedVersion
      delete app.failedVersion
      await put(tx, 'installed', id, app)
    })
    await activateLocked(id)
  })
  broadcast({ id })
}
export async function uninstall(id: string) {
  await appLock(id, () =>
    transaction(['installed'], 'readwrite', async (tx) => {
      const app = await read<Installed>(tx, 'installed', id)
      if (!app) return
      if (app.state !== 'removing') {
        app.state = 'removing'
        app.generation++
        await put(tx, 'marks', id, { ...(await read<object>(tx, 'marks', id)), generation: app.generation })
        await put(tx, 'installed', id, app)
      }
    })
  )
  broadcast({ id })
  // An uninstalled app's notices die with it: the cards can only unlock into
  // nothing, and iOS drops them at removal too.
  clearNotices(id)
  await finishRemoval(id)
}
async function finishRemoval(id: string) {
  await appLock(id, () =>
    transaction([...STORES], 'readwrite', async (tx) => {
      const app = await read<Installed>(tx, 'installed', id)
      if (app?.state !== 'removing' || (await freshLeases(tx, id))) return
      const releases = (await result(tx.objectStore('releases').getAll())) as StoredRelease[]
      for (const bundle of releases)
        if (bundle.release.manifest.id === id) tx.objectStore('releases').delete(releaseId(bundle.release))
      for (const store of ['appdata', 'appfiles', 'checkpoints', 'recovery', 'widgets', 'leases'] as const)
        tx.objectStore(store).delete(range(id))
      for (const store of ['installed', 'meta', 'legacy'] as const) tx.objectStore(store).delete(id)
    })
  )
  broadcast({ id })
}
export async function reconcile() {
  const apps = await allInstalled()
  for (const app of apps) {
    if (app.state === 'removing') await finishRemoval(app.id)
    else {
      await activate(app.id)
      await appLock(app.id, () => migrateNotes(app.id))
    }
  }
  const bundles = await transaction(
    ['releases'],
    'readonly',
    (tx) => result(tx.objectStore('releases').getAll()) as Promise<StoredRelease[]>
  )
  for (const bundle of bundles)
    if (Date.now() - bundle.committedAt > 600000)
      await appLock(bundle.release.manifest.id, () =>
        transaction(['installed', 'releases', 'checkpoints'], 'readwrite', async (tx) => {
          const id = bundle.release.manifest.id
          const app = await read<Installed>(tx, 'installed', id)
          const rid = releaseId(bundle.release)
          if ([app?.current, app?.candidate, app?.recovery?.release, app?.failedVersion].includes(rid)) return
          // Older recovery code is retained until the trial has proved itself.
          if (app?.state === 'trial' && (await read(tx, 'checkpoints', [id, rid]))) return
          tx.objectStore('releases').delete(rid)
          tx.objectStore('checkpoints').delete([id, rid])
        })
      )
}
