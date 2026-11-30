// The site's one copy of the mirror origin (the shell keeps its own in runtime/cdn.ts).
export const CDN_ORIGIN = 'https://cdn.duo.doan-labs.com'
// The shell's stall limit (packages/shell/runtime/cdn.ts, STALL_MS); cdn.test.ts there keeps them in step.
export const STALL_MS = 10_000

const hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('')

/**
 * The body, or undefined once it would pass the size this build recorded: a bad mirror cannot
 * fill memory. `progress` runs on every chunk, so a stall timer can tell slow from stuck.
 */
async function capped(response: Response, size: number, progress: () => void) {
  if (!response.body) return undefined
  if (Number(response.headers.get('content-length') ?? 0) > size) {
    // Cancelled, not left open: the origin fetch that follows should not share the connection with it.
    void response.body.cancel().catch(() => {})
    return undefined
  }
  const bytes = new Uint8Array(size)
  let filled = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return filled === size ? bytes : undefined
    progress()
    if (filled + value.length > size) {
      void reader.cancel().catch(() => {})
      return undefined
    }
    bytes.set(value, filled)
    filled += value.length
  }
}

/**
 * Large compiler artifacts are public immutable bytes, so production reads them from R2 first.
 * The mirror is only a byte cache: a body must have the size and digest this build recorded,
 * and the site's own copy is the fallback for a miss, an outage or a mismatch.
 */
export async function builderAsset(path: string, sha256: string, size: number) {
  const urls = globalThis.location?.hostname === 'duo.doan-labs.com' ? [`${CDN_ORIGIN}${path}`, path] : [path]
  for (const [i, url] of urls.entries()) {
    // Only the mirror is cut off, and only when it stops sending: a slow link still finishes it,
    // and the origin, the last source, keeps the whole compile budget it had before the mirror.
    const stop = new AbortController()
    const mirror = i < urls.length - 1
    // A mirror that trickles also gives way after 20 s in total, leaving the origin most of the
    // 45 s compile budget instead of failing the compile on the mirror's account.
    const budget = mirror ? setTimeout(() => stop.abort(), 20000) : undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const progress = () => {
      clearTimeout(timer)
      if (mirror) timer = setTimeout(() => stop.abort(), STALL_MS)
    }
    try {
      progress()
      const response = await fetch(url, { credentials: 'omit', signal: stop.signal })
      if (!response.ok) continue
      const bytes = await capped(response, size, progress)
      if (bytes && (await hex(bytes)) === sha256) return bytes
    } catch {
      // The next source decides; only running out of them is an error.
    } finally {
      clearTimeout(timer)
      clearTimeout(budget)
    }
  }
  throw new Error('Compiler assets unavailable. Reload the page.')
}
