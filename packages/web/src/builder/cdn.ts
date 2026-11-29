const MIRROR = 'https://cdn.duo.doan-labs.com'

const hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('')

/**
 * Large compiler artifacts are public immutable bytes, so production reads them from R2 first.
 * The mirror is only a byte cache: a body must match the digest this build recorded, and the
 * site's own copy is the fallback for a miss, an outage or a mismatch.
 */
export async function builderAsset(path: string, sha256: string) {
  const urls = globalThis.location?.hostname === 'duo.doan-labs.com' ? [`${MIRROR}${path}`, path] : [path]
  for (const url of urls) {
    try {
      // Bounded so a hung mirror falls through to the origin instead of stalling the compiler.
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30000) })
      if (!response.ok) continue
      const bytes = new Uint8Array(await response.arrayBuffer())
      if ((await hex(bytes)) === sha256) return bytes
    } catch {
      // The next source decides; only running out of them is an error.
    }
  }
  throw new Error('Compiler assets unavailable. Reload the page.')
}
