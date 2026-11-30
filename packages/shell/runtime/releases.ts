import { REQUIRES_PLATFORM, semver, supports } from '../../sdk/compat.ts'
import { documentPolicy } from '../../sdk/document-policy.ts'
import { PlatformError } from '../../sdk/guards.ts'
import { type CatalogRelease, type Release, releaseId, releaseValid } from '../../sdk/manifest.ts'
import { STALL_MS } from './cdn.ts'
import type { StoredRelease } from './database.ts'

// E0 measured Notes at 337,623 bytes. Leave room for the SDK and application growth.
export const BUNDLE_SOFT = 1024 * 1024
export const BUNDLE_HARD = 4 * 1024 * 1024
export const RELEASE_HARD = 8 * 1024 * 1024
export async function digest(data: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}
export async function boundedFetch(
  url: string,
  bound: number,
  progress?: (bytes: number) => void
): Promise<Uint8Array<ArrayBuffer>> {
  // A stall limit hands a hung mirror over to the origin quickly, while a slow but moving download
  // of a large release still finishes. The total budget (30 s plus 16 KiB/s of the declared size)
  // stops a host that trickles a byte every few seconds from holding an install (a first open
  // waits on it) forever.
  const stop = new AbortController()
  const budget = setTimeout(() => stop.abort(new Error('Download too slow')), 30000 + (bound / 16384) * 1000)
  let timer: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stop.abort(new Error('Download stalled')), STALL_MS)
  }
  alive()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    // Static hosts canonicalise paths (`+` → `%2B`, `app.html` → `app`) with redirects, so follow them
    // but never off the origin we asked; every byte is hash-checked by the caller anyway.
    const response = await fetch(url, { redirect: 'follow', credentials: 'omit', signal: stop.signal })
    if (new URL(response.url).origin !== new URL(url, location.href).origin) throw new Error('Download left its origin')
    if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`)
    const reader = response.body.getReader()
    try {
      while (true) {
        alive()
        const { value, done } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > bound) throw new Error('Download exceeds declared size')
        chunks.push(value)
        progress?.(bytes)
      }
    } catch (error) {
      await reader.cancel().catch(() => {})
      throw error
    }
  } finally {
    clearTimeout(timer)
    clearTimeout(budget)
  }
  const data = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.length
  }
  return data
}
/** Thrown when the caller's `accept` turns a release down after reading only its metadata. */
export class Declined extends Error {}

/**
 * Whether `next` is a later build of the same app than `current`: version first, then build time.
 * Installed builds stamped with no real time (the epoch, from history-less builds) cannot prove
 * they are newer, so they yield to any same-version build rather than freeze updates.
 */
export function laterBuild(next: Release, current: Release) {
  const a = semver(next.manifest.version)
  const b = semver(current.manifest.version)
  // A prerelease precedes its stable version (semver 11.3); prerelease-to-prerelease falls to time.
  const stable = (v: typeof a) => (v && v.prerelease.length === 0 ? 1 : 0)
  const order = a && b ? a.major - b.major || a.minor - b.minor || a.patch - b.patch || stable(a) - stable(b) : 0
  if (order) return order > 0
  const x = Date.parse(next.build.at)
  const y = Date.parse(current.build.at)
  // An installed build with no real time is replaced by any timed one; an untimed candidate never
  // replaces a timed install, so a stale tab cannot push a legacy build back over a new one.
  // Two untimed builds fall to the hash, so the order stays one-way.
  if (!(y > 0) && x > 0) return true
  if (!(x > 0) && y > 0) return false
  if (!(x > 0)) return next.build.hash > current.build.hash
  // Equal times (one commit, rebuilt against a newer kit) break on the build hash, as the
  // catalog's own ordering does, so every tab settles on the same release.
  return x > y || (x === y && next.build.hash > current.build.hash)
}

export async function download(
  base: string,
  id: string,
  listed?: CatalogRelease,
  progress?: (ratio: number) => void,
  dev = false,
  firstParty = false,
  accept?: (release: Release) => boolean
): Promise<StoredRelease> {
  const url = new URL(base, location.href)
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  // The catalog hash makes metadata content-addressed even inside an otherwise immutable release URL.
  const metadataUrl = new URL('release.json', url)
  if (listed) metadataUrl.searchParams.set('sha256', listed.sha256)
  const metadata = await boundedFetch(metadataUrl.href, 64 * 1024)
  if (listed && (await digest(metadata)) !== listed.sha256) throw new Error('Release metadata hash mismatch')
  const parsed: unknown = JSON.parse(new TextDecoder().decode(metadata))
  if (!releaseValid(parsed, dev) || !supports(parsed.build.sdk, dev)) throw new Error(REQUIRES_PLATFORM)
  const release: Release = parsed
  if (release.manifest.id !== id || (listed && releaseId(release) !== listed.release))
    throw new Error('Release identity mismatch')
  if (listed && url.origin !== location.origin && !firstParty && release.manifest.permissions?.length)
    throw new Error('Device permissions are not enabled for external developer catalogs')
  // Before the payload: a declined release costs only its metadata.
  if (accept && !accept(release)) throw new Declined('Release declined')
  const total = release.files.reduce((sum, file) => sum + file.bytes, 0)
  if (total > RELEASE_HARD || release.files.find((f) => f.path === 'app.html')!.bytes > BUNDLE_HARD)
    throw new Error('App exceeds the bundle limit')
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  let received = 0
  for (const file of release.files) {
    const data = await boundedFetch(
      new URL(file.path, url).href,
      Math.min(RELEASE_HARD, Math.ceil(file.bytes * 1.01)),
      (count) => progress?.((received + count) / total)
    )
    if (data.length !== file.bytes || (await digest(data)) !== file.sha256)
      throw new Error(`Hash or size mismatch: ${file.path}`)
    received += data.length
    files.set(file.path, data)
  }
  const joined = new Uint8Array(total)
  let offset = 0
  for (const [, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    joined.set(data, offset)
    offset += data.length
  }
  if ((await digest(joined)).slice(0, 8) !== release.build.hash) throw new Error('Build hash mismatch')
  const html = new TextDecoder('utf-8', { fatal: true }).decode(files.get('app.html'))
  await verifyDocument(html, release)
  return {
    release,
    html,
    icons: [...files]
      .filter(([path]) => path !== 'app.html')
      .map(([path, data]) => new Blob([data], { type: path.endsWith('.webp') ? 'image/webp' : 'image/png' })),
    committedAt: Date.now()
  }
}

export async function verifyDocument(html: string, release: Release) {
  const document = new DOMParser().parseFromString(html, 'text/html')
  if (document.head.firstElementChild?.getAttribute('http-equiv')?.toLowerCase() !== 'content-security-policy')
    throw new PlatformError('E_PROTOCOL', 'App document has no leading policy')
  const scripts = [...document.querySelectorAll('script')]
  const styles = [...document.querySelectorAll('style')]
  if (
    scripts.length !== 1 ||
    scripts[0]!.hasAttribute('src') ||
    scripts[0]!.type !== 'module' ||
    styles.length !== 2 ||
    styles[1]!.id !== 'duo-dynamic' ||
    styles[1]!.textContent !== ''
  )
    throw new PlatformError('E_PROTOCOL', 'App document must use the single-file builder')
  const hash64 = async (value: string) =>
    btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))))
  const expected = documentPolicy(
    await hash64(scripts[0]!.textContent),
    await Promise.all(styles.map((style) => hash64(style.textContent))),
    release.manifest.network
  )
  if (document.head.firstElementChild.getAttribute('content') !== expected)
    throw new PlatformError('E_PROTOCOL', 'Document policy does not match its declared network and content hashes')
}
