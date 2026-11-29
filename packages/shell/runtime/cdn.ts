// The public R2 hostname mirrors immutable first-party release bytes for production.
// It is an optimization only: callers keep the same-origin URL as the authenticated fallback.
export const CDN_ORIGIN = 'https://cdn.duo.doan-labs.com'
// How long a download may go without a byte before it is given up (and a mirror read falls back).
// The site's builder keeps the same number in packages/web/src/builder/cdn.ts; cdn.test.ts checks both.
export const STALL_MS = 10_000

export function cdnMirror(path: string) {
  return globalThis.location?.hostname === 'duo.doan-labs.com' && path.startsWith('/') ? `${CDN_ORIGIN}${path}` : path
}

/**
 * Store and Settings icons point at the mirror. Those apps render in this document, so one
 * capture listener (image errors do not bubble) moves any failed mirror image to the site's own
 * copy, without every <img> having to know about the mirror.
 */
export function mirrorImageFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target
      if (img instanceof HTMLImageElement && img.src.startsWith(`${CDN_ORIGIN}/`))
        img.src = img.src.slice(CDN_ORIGIN.length)
    },
    true
  )
}

export function firstPartyMirror(url: string) {
  return globalThis.location?.hostname === 'duo.doan-labs.com' && new URL(url, location.href).origin === CDN_ORIGIN
}
