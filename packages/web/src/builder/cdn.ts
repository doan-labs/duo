// The site's one copy of the mirror origin (the shell keeps its own in runtime/cdn.ts).
export const CDN_ORIGIN = 'https://cdn.duo.doan-labs.com'

const hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('')

/** The body, or undefined once it would pass the size this build recorded: a bad mirror cannot fill memory. */
async function capped(response: Response, size: number) {
  if (Number(response.headers.get('content-length') ?? 0) > size || !response.body) return undefined
  const bytes = new Uint8Array(size)
  let filled = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return filled === size ? bytes : undefined
    if (filled + value.length > size) {
      void reader.cancel()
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
  for (const url of urls) {
    try {
      // Bounded so a hung mirror falls through to the origin instead of stalling the compiler.
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30000) })
      if (!response.ok) continue
      const bytes = await capped(response, size)
      if (bytes && (await hex(bytes)) === sha256) return bytes
    } catch {
      // The next source decides; only running out of them is an error.
    }
  }
  throw new Error('Compiler assets unavailable. Reload the page.')
}
